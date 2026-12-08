/**
 * Контроллер для Tilda frontend
 * Предоставляет оптимизированные эндпоинты для работы с фронтендом
 */

const db = require('../config/database');

const scaleNutrition = ({ calories, proteins, fats, carbohydrates }, factor) => ({
  calories: calories * factor,
  proteins: proteins * factor,
  fats: fats * factor,
  carbohydrates: carbohydrates * factor
});

/**
 * Получить все данные для меню Tilda в одном запросе
 * GET /api/tilda/menu
 *
 * Возвращает:
 * - Список городов с датами старта
 * - Все программы питания с ценами
 * - Базовую информацию о блюдах для каждой программы
 *
 * Query параметры:
 * - subdomain: поддомен города (kzn, smr, tlt, dmt или пусто для Ульяновска)
 * - city: название города (альтернатива subdomain)
 */
const getTildaMenu = async (req, res) => {
  try {
    const { subdomain, city } = req.query;

    // Маппинг поддоменов на города
    const subdomainMap = {
      'kzn': 'Казань',
      'smr': 'Самара',
      'tlt': 'Тольятти',
      'dmt': 'Димитровград',
      '': 'Ульяновск'
    };

    // Определяем город
    let currentCity = city || (subdomain !== undefined ? subdomainMap[subdomain] : null);

    // 1. Получаем все города
    const citiesResult = await db.query(`
      SELECT
        id,
        title,
        sort,
        started_at
      FROM cities
      ORDER BY sort ASC
    `);

    const cities = citiesResult.rows.map(city => ({
      id: city.id,
      title: city.title,
      sort: city.sort,
      startedAt: city.started_at,
      subdomain: Object.keys(subdomainMap).find(key => subdomainMap[key] === city.title) || ''
    }));

    // Если город не указан, берем первый
    if (!currentCity && cities.length > 0) {
      currentCity = cities[0].title;
    }

    // Находим текущий город
    const cityData = cities.find(c => c.title === currentCity) || cities[0];

    // 2. Получаем все программы питания с ценами по всем городам
    const programsResult = await db.query(`
      SELECT
        np.id,
        np.title,
        np.emoji,
        np.description,
        np.slogan,
        np.data,
        np.sort,
        np.created_at,
        np.updated_at,
        COALESCE(
          (
            SELECT json_agg(DISTINCT city_obj)
            FROM (
              SELECT jsonb_build_object(
                'id', c.id,
                'title', c.title,
                'startedAt', c.started_at
              ) as city_obj
              FROM city_nutrition_programs cnp2
              JOIN cities c ON cnp2.city_id = c.id
              WHERE cnp2.nutrition_program_id = np.id
            ) cities_subquery
          ),
          '[]'
        ) as cities,
        COALESCE(
          (
            SELECT json_agg(price_obj ORDER BY (price_obj->>'cityId')::int, (price_obj->>'days')::int)
            FROM (
              SELECT jsonb_build_object(
                'id', p.id,
                'cityId', p.city_id,
                'days', p.days,
                'price', p.price,
                'oldPrice', p.old_price
              ) as price_obj
              FROM prices p
              WHERE p.nutrition_program_id = np.id
            ) prices_subquery
          ),
          '[]'
        ) as prices,
        COALESCE(
          (
            SELECT COUNT(*)
            FROM nutrition_program_dishes npd
            JOIN dishes d ON d.id = npd.dish_id
            WHERE npd.nutrition_program_id = np.id
              AND npd.day_of_week = 1
              AND npd.week_number = 1
              AND d.in_program
          ),
          0
        ) as dishes_per_day
      FROM nutrition_programs np
      ORDER BY np.sort ASC
    `);

    // 3. Формируем ответ в удобном для фронтенда формате
    const programs = programsResult.rows.map(program => {
      const data = program.data || {};

      return {
        id: program.id,
        title: program.title,
        emoji: program.emoji,
        sort: program.sort,
        description: program.description || '',
        slogan: program.slogan || '',
        dishesPerDay: parseInt(program.dishes_per_day) || 0,
        nutrition: {
          caloriesFrom: data.calories_from || null,
          caloriesTo: data.calories_to || null,
          proteins: data.proteins || null,
          fats: data.fats || null,
          carbohydrates: data.carbohydrates || null,
        },
        prices: (program.prices || []).reduce((acc, price) => {
          const cId = price.cityId;
          if (!acc[cId]) acc[cId] = [];
          acc[cId].push({
            id: price.id,
            days: price.days,
            price: parseFloat(price.price),
            oldPrice: price.oldPrice ? parseFloat(price.oldPrice) : null,
            label: price.days === 1 ? 'Пробный день' : `${price.days} дней`,
            pricePerDay: Math.ceil(parseFloat(price.price) / price.days)
          });
          return acc;
        }, {}),
        cities: program.cities || [],
        // Дата старта для текущего города
        startedAt: cityData ? cityData.startedAt : null
      };
    });

    // 4. Получаем информацию о блюдах (только базовую для меню)
    // Примечание: полные данные блюд лучше получать отдельным запросом при необходимости
    const dishesCountResult = await db.query(`
      SELECT
        COUNT(DISTINCT d.id) as total_dishes
      FROM dishes d
    `);

    // Формируем итоговый ответ
    const response = {
      cities: cities,
      currentCity: cityData,
      programs: programs,
      meta: {
        totalDishes: parseInt(dishesCountResult.rows[0]?.total_dishes || 0),
        totalPrograms: programs.length,
        totalCities: cities.length,
        maxWeeks: 4,
        maxDays: 7,
        generatedAt: new Date().toISOString()
      }
    };

    res.json(response);
  } catch (error) {
    console.error('Ошибка при получении данных для Tilda:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: 'Не удалось получить данные для меню'
    });
  }
};

/**
 * Получить блюда для конкретной программы
 * GET /api/tilda/menu/:programId/dishes
 *
 * Query параметры:
 * - week: номер недели (1-4), опционально
 * - day: день недели (1-7), опционально
 */
const getProgramDishes = async (req, res) => {
  try {
    const { programId } = req.params;
    const { week, day } = req.query;

    // Получаем коэффициент порции для программы
    const coeffResult = await db.query(
      'SELECT COALESCE(portion_coefficient, 1.0) as portion_coefficient FROM nutrition_programs WHERE id = $1',
      [programId]
    );
    const portionCoefficient = coeffResult.rows.length > 0
      ? parseFloat(coeffResult.rows[0].portion_coefficient)
      : 1.0;

    let query = `
      SELECT
        d.id,
        d.title,
        d.image,
        d.weight AS catalog_weight,
        to_jsonb(o) AS declared_nutrition,
        npd.day_of_week,
        npd.week_number,
        npd.dish_number,
        COALESCE(
          (
            SELECT string_agg(i.title || ' (' || ROUND(di.quantity * $2) || ' г)', ', ')
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          'Нет информации'
        ) as ingredients_text,
        -- Массив названий ингредиентов (без количества) для карточки
        COALESCE(
          (
            SELECT json_agg(i.title ORDER BY di.id)
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          '[]'
        ) as ingredients,
        -- Общий вес блюда (сумма всех ингредиентов с учётом коэффициента порции)
        COALESCE(
          (
            SELECT ROUND(SUM(di.quantity * $2))
            FROM dish_ingredients di
            WHERE di.dish_id = d.id
          ),
          0
        ) as total_weight,
        -- Общая калорийность блюда (с учётом коэффициента порции)
        COALESCE(
          (
            SELECT SUM(
              (i.calories * di.quantity * $2 / 100)::numeric(10,2)
            )
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          0
        ) as total_calories,
        -- Общие белки блюда
        COALESCE(
          (
            SELECT SUM(
              (i.proteins * di.quantity * $2 / 100)::numeric(10,2)
            )
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          0
        ) as total_proteins,
        -- Общие жиры блюда
        COALESCE(
          (
            SELECT SUM(
              (i.fats * di.quantity * $2 / 100)::numeric(10,2)
            )
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          0
        ) as total_fats,
        -- Общие углеводы блюда
        COALESCE(
          (
            SELECT SUM(
              (i.carbohydrates * di.quantity * $2 / 100)::numeric(10,2)
            )
            FROM dish_ingredients di
            JOIN ingredients i ON di.ingredient_id = i.id
            WHERE di.dish_id = d.id
          ),
          0
        ) as total_carbohydrates
      FROM nutrition_program_dishes npd
      JOIN dishes d ON npd.dish_id = d.id
      LEFT JOIN dish_nutrition_overrides o ON o.dish_id = d.id
      WHERE npd.nutrition_program_id = $1
        AND d.in_program -- снятый флаг = черновик, в меню программы не показываем
    `;

    const params = [programId, portionCoefficient];

    if (day) {
      params.push(parseInt(day));
      query += ` AND npd.day_of_week = $${params.length}`;
    }

    query += ` ORDER BY npd.day_of_week, npd.week_number, npd.dish_number`;

    const result = await db.query(query, params);

    // Логируем первую строку для отладки
    if (result.rows.length > 0) {
      console.log('Первая строка из БД:', {
        id: result.rows[0].id,
        title: result.rows[0].title,
        ingredients_text: result.rows[0].ingredients_text,
        total_weight: result.rows[0].total_weight,
        total_calories: result.rows[0].total_calories,
        day_of_week: result.rows[0].day_of_week,
        week_number: result.rows[0].week_number
      });
    }

    // Группируем блюда по дням и неделям
    const dishes = result.rows.map((row, index) => {
      const declared = row.catalog_weight && row.declared_nutrition;
      const totalWeight = declared ? row.catalog_weight * portionCoefficient : (parseFloat(row.total_weight) || 0);

      // Заданное КБЖУ уже на 100 г, коэффициент программы меняет только размер порции.
      const per100 = value => totalWeight > 0 ? Math.round((parseFloat(value) / totalWeight) * 100) : 0;
      const nutrition = declared ? scaleNutrition(declared, 1) : {
        calories: per100(row.total_calories),
        proteins: per100(row.total_proteins),
        fats: per100(row.total_fats),
        carbohydrates: per100(row.total_carbohydrates)
      };

      // Логируем каждую строку для отладки (только первые 3)
      if (index < 3) {
        console.log('Маппинг строки:', {
          title: row.title,
          total_weight: totalWeight,
          calories_per_100g: nutrition.calories,
          proteins_per_100g: nutrition.proteins,
          fats_per_100g: nutrition.fats,
          carbs_per_100g: nutrition.carbohydrates
        });
      }

      return {
        id: row.id,
        title: row.title,
        image: row.image || '',
        dayOfWeek: row.day_of_week,
        weekNumber: row.week_number,
        dishNumber: row.dish_number,
        ingredients: row.ingredients || [],
        ingredientsText: row.ingredients_text || 'Нет информации',
        totalWeight: Math.round(totalWeight),
        nutrition
      };
    });

    res.json({
      programId: parseInt(programId),
      dishes: dishes,
      meta: {
        totalDishes: dishes.length,
        week: week ? parseInt(week) : null,
        day: day ? parseInt(day) : null
      }
    });
  } catch (error) {
    console.error('Ошибка при получении блюд программы:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: 'Не удалось получить блюда программы'
    });
  }
};

/**
 * Получить детальную информацию о блюде
 * GET /api/tilda/dishes/:dishId
 */
const getDishDetails = async (req, res) => {
  try {
    const { dishId } = req.params;

    const result = await db.query(`
      SELECT
        d.id,
        d.title,
        d.image,
        d.weight,
        (SELECT to_jsonb(o) FROM dish_nutrition_overrides o WHERE o.dish_id = d.id) AS declared_nutrition,
        d.created_at,
        d.updated_at,
        COALESCE(
          json_agg(
            jsonb_build_object(
              'id', i.id,
              'title', i.title,
              'quantity', di.quantity,
              'calories', i.calories,
              'proteins', i.proteins,
              'fats', i.fats,
              'carbohydrates', i.carbohydrates
            ) ORDER BY di.id
          ) FILTER (WHERE i.id IS NOT NULL),
          '[]'
        ) as ingredients
      FROM dishes d
      LEFT JOIN dish_ingredients di ON d.id = di.dish_id
      LEFT JOIN ingredients i ON di.ingredient_id = i.id
      WHERE d.id = $1
      GROUP BY d.id, d.title, d.image, d.created_at, d.updated_at
    `, [dishId]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: 'Not found',
        message: 'Блюдо не найдено'
      });
    }

    const dish = result.rows[0];

    // В деталях возвращается КБЖУ всей порции, а состав остаётся рецептурным.
    const totalNutrition = dish.weight && dish.declared_nutrition
      ? scaleNutrition(dish.declared_nutrition, dish.weight / 100)
      : (dish.ingredients || []).reduce((acc, ing) => {
        const quantity = parseFloat(ing.quantity) / 100;
        return {
          calories: acc.calories + (parseFloat(ing.calories) * quantity),
          proteins: acc.proteins + (parseFloat(ing.proteins) * quantity),
          fats: acc.fats + (parseFloat(ing.fats) * quantity),
          carbohydrates: acc.carbohydrates + (parseFloat(ing.carbohydrates) * quantity)
        };
      }, { calories: 0, proteins: 0, fats: 0, carbohydrates: 0 });

    // Формируем строку ингредиентов
    const ingredientsText = (dish.ingredients || [])
      .map(ing => `${ing.title} (${ing.quantity} г)`)
      .join(', ');

    res.json({
      id: dish.id,
      title: dish.title,
      image: dish.image || '',
      ingredients: dish.ingredients || [],
      ingredientsText: ingredientsText,
      nutrition: {
        calories: Math.round(totalNutrition.calories),
        proteins: Math.round(totalNutrition.proteins * 10) / 10,
        fats: Math.round(totalNutrition.fats * 10) / 10,
        carbohydrates: Math.round(totalNutrition.carbohydrates * 10) / 10
      }
    });
  } catch (error) {
    console.error('Ошибка при получении деталей блюда:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: 'Не удалось получить информацию о блюде'
    });
  }
};

/**
 * Данные для конструктора «Собери своё меню»
 * GET /api/tilda/constructor
 *
 * Возвращает:
 * - Приёмы пищи, в которых есть хотя бы одно блюдо (пустые разделы на сайте не показываются)
 * - Блюда конструктора: in_constructor, заполнены цена и вес, указан хотя бы один приём
 *
 * КБЖУ на 100 г берётся из заданных данных, иначе по ингредиентам; КБЖУ порции — по dishes.weight.
 *
 * Query параметры:
 * - dates: даты через запятую (ГГГГ-ММ-ДД, до 31 шт.) — тогда в ответе availability:
 *   какие блюда продаются в каждую дату (цикл constructor_menu + исключения на дату
 *   + остатки предыдущего дня, см. CONSTRUCTOR_CARRYOVER_DAYS),
 *   а в dishes — только блюда, доступные хотя бы в одну из дат
 * - city: город (cities.title) — от его даты старта считается неделя цикла;
 *   по умолчанию первый город
 * Без dates — все блюда конструктора без привязки к датам (старые версии скрипта).
 */
const MAX_CONSTRUCTOR_DATES = 31;

// Блюда хранятся несколько дней: на дату продаём и меню стольких предыдущих дней (1 — вчерашнее)
const CONSTRUCTOR_CARRYOVER_DAYS = 1;

const parseConstructorDates = (value) => {
  if (!value) return null;
  const dates = String(value).split(',').map(date => date.trim()).filter(Boolean);
  if (!dates.length || dates.length > MAX_CONSTRUCTOR_DATES) return undefined;
  const valid = dates.every((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return !isNaN(parsed) && parsed.toISOString().slice(0, 10) === date;
  });
  return valid ? Array.from(new Set(dates)).sort() : undefined;
};

const getConstructorMenu = async (req, res) => {
  try {
    const dates = parseConstructorDates(req.query.dates);
    if (dates === undefined) {
      return res.status(400).json({
        error: 'Bad request',
        message: `dates — до ${MAX_CONSTRUCTOR_DATES} дат через запятую в формате ГГГГ-ММ-ДД`
      });
    }

    // Меню по датам: какие блюда продаются в каждую дату
    let city = null;
    let availableByDate = null;
    if (dates) {
      const cityResult = await db.query(
        `SELECT id, title FROM cities
         ORDER BY (title = $1) DESC, sort ASC
         LIMIT 1`,
        [req.query.city || '']
      );
      city = cityResult.rows[0] || null;

      const menuResult = city ? await db.query(
        `SELECT day::DATE::TEXT AS date, m.dish_id
         FROM unnest($1::DATE[]) AS day
         CROSS JOIN LATERAL constructor_menu_with_carryover(day::DATE, $2, $3) m
         WHERE NOT m.removed`,
        [dates, city.id, CONSTRUCTOR_CARRYOVER_DAYS]
      ) : { rows: [] };

      availableByDate = new Map(dates.map(date => [date, new Set()]));
      menuResult.rows.forEach(row => availableByDate.get(row.date).add(row.dish_id));
    }

    const menuDishIds = availableByDate
      ? Array.from(new Set([].concat(...Array.from(availableByDate.values(), set => Array.from(set)))))
      : null;

    const result = await db.query(`
      WITH visible AS (
        SELECT id, title, image, price, price_old, weight
        FROM dishes
        WHERE in_constructor
          AND price IS NOT NULL
          AND weight IS NOT NULL
          AND ($1::INTEGER[] IS NULL OR id = ANY($1))
      ),
      dish_types AS (
        SELECT dmt.dish_id, array_agg(DISTINCT mt.slug) AS meal_types
        FROM dish_meal_types dmt
        JOIN meal_types mt ON mt.id = dmt.meal_type_id
        WHERE dmt.dish_id IN (SELECT id FROM visible)
        GROUP BY dmt.dish_id
      ),
      dish_nutrition AS (
        SELECT
          di.dish_id,
          SUM(di.quantity) AS ingredients_weight,
          SUM(i.calories * di.quantity / 100) AS calories,
          SUM(i.proteins * di.quantity / 100) AS proteins,
          SUM(i.fats * di.quantity / 100) AS fats,
          SUM(i.carbohydrates * di.quantity / 100) AS carbohydrates,
          json_agg(i.title ORDER BY di.id) AS ingredients
        FROM dish_ingredients di
        JOIN ingredients i ON i.id = di.ingredient_id
        WHERE di.dish_id IN (SELECT id FROM visible)
        GROUP BY di.dish_id
      )
      SELECT v.*, dt.meal_types, dn.ingredients_weight, dn.calories, dn.proteins,
             dn.fats, dn.carbohydrates, dn.ingredients, to_jsonb(o) AS declared_nutrition
      FROM visible v
      JOIN dish_types dt ON dt.dish_id = v.id
      LEFT JOIN dish_nutrition dn ON dn.dish_id = v.id
      LEFT JOIN dish_nutrition_overrides o ON o.dish_id = v.id
      ORDER BY v.title
    `, [menuDishIds]);

    const dishes = result.rows.map(row => {
      const weight = parseInt(row.weight);
      const ingredientsWeight = parseFloat(row.ingredients_weight) || 0;

      const nutrition100 = row.declared_nutrition || (ingredientsWeight > 0
        ? scaleNutrition({
          calories: parseFloat(row.calories) || 0,
          proteins: parseFloat(row.proteins) || 0,
          fats: parseFloat(row.fats) || 0,
          carbohydrates: parseFloat(row.carbohydrates) || 0
        }, 100 / ingredientsWeight)
        : null);
      const portion = nutrition100 && scaleNutrition(nutrition100, weight / 100);

      const round = (value, factor = 1) => Math.round(value * factor) / factor;

      return {
        id: row.id,
        sku: `D${row.id}`,
        title: row.title,
        image: row.image || '',
        price: parseFloat(row.price),
        oldPrice: row.price_old !== null ? parseFloat(row.price_old) : null,
        weight: weight,
        mealTypes: row.meal_types,
        ingredients: row.ingredients || [],
        // null — нет заданного КБЖУ и граммовок ингредиентов
        nutrition: nutrition100 ? {
          per100: {
            calories: round(nutrition100.calories),
            proteins: round(nutrition100.proteins, 10),
            fats: round(nutrition100.fats, 10),
            carbohydrates: round(nutrition100.carbohydrates, 10)
          },
          portion: {
            calories: round(portion.calories),
            proteins: round(portion.proteins, 10),
            fats: round(portion.fats, 10),
            carbohydrates: round(portion.carbohydrates, 10)
          }
        } : null
      };
    });

    // Только приёмы, в которых есть блюда
    const usedMealTypes = new Set(dishes.flatMap(dish => dish.mealTypes));
    const mealTypesResult = await db.query(
      'SELECT id, slug, title, sort FROM meal_types ORDER BY sort, id'
    );
    const mealTypes = mealTypesResult.rows.filter(type => usedMealTypes.has(type.slug));

    const response = {
      mealTypes,
      dishes,
      meta: {
        totalDishes: dishes.length,
        generatedAt: new Date().toISOString()
      }
    };

    // В доступность попадают только блюда, которые можно продать (есть в dishes)
    if (availableByDate) {
      const sellable = new Set(dishes.map(dish => dish.id));
      response.city = city ? city.title : null;
      response.availability = {};
      availableByDate.forEach((ids, date) => {
        response.availability[date] = Array.from(ids).filter(id => sellable.has(id)).sort((a, b) => a - b);
      });
    }

    res.json(response);
  } catch (error) {
    console.error('Ошибка при получении данных конструктора:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: 'Не удалось получить блюда конструктора'
    });
  }
};

module.exports = {
  getTildaMenu,
  getProgramDishes,
  getDishDetails,
  getConstructorMenu
};
