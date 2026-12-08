-- Подтверждённые параметры каталога. Названия, фото, рецептуры, флаги и расписание существующих блюд не меняем.
ALTER TABLE dishes ADD COLUMN shop_price NUMERIC(10, 2) CHECK (shop_price >= 0);
COMMENT ON COLUMN dishes.shop_price IS 'Справочная цена в лавке, не прежняя цена Fitbox';

CREATE TEMP TABLE catalog_update (
    dish_id INTEGER PRIMARY KEY,
    expected_title TEXT NOT NULL,
    weight INTEGER NOT NULL,
    price NUMERIC(10, 2) NOT NULL,
    shop_price NUMERIC(10, 2),
    calories NUMERIC(6, 2) NOT NULL,
    proteins NUMERIC(6, 2) NOT NULL,
    fats NUMERIC(6, 2) NOT NULL,
    carbohydrates NUMERIC(6, 2) NOT NULL
) ON COMMIT DROP;

INSERT INTO catalog_update VALUES
    (141, 'Филе курицы в сливочном соусе с гречкой', 250, 153, 229, 173, 10, 5, 20),
    (142, 'Азу по-татарски с пюре из батата', 240, 226, 339, 118, 7, 5, 11),
    (143, 'Грудка на пару с запечёными овощами', 180, 193, 289, 111, 10, 4, 6),
    (144, 'Грудка куриная с картофельным пюре и квашеной капустой', 350, 246, 369, 119, 10, 6, 7),
    (145, 'Паста орзо с песто и запечённой курицей', 200, 177, 265, 175, 9, 10, 15),
    (146, 'Суп Том ям с кальмаром и рисом', 330, 297, 445, 78, 5, 3, 6),
    (147, 'Паста Тортильони с сыром фета и ароматными травами', 240, 178, 267, 160, 5, 9, 18),
    (148, 'Крем-суп тыквенный карри с креветками', 250, 210, NULL, 65, 5, 3, 6),
    (149, 'Удон из пшеничной лапши, с морепродуктами', 250, 199, 299, 140, 8, 4, 20),
    (150, 'Утиная грудка су-вид в терияки глазури с запечённым картофелем бэби', 230, 260, 389, 175, 12, 10, 12),
    (151, 'Салат Цезарь с жареными креветками', 150, 250, 375, 173, 8, 12, 8),
    (152, 'Чиабатта с курицей, пармезаном в соусе «Цезарь»', 160, 266, NULL, 265, 11, 15, 25),
    (153, 'Чикенстроганов с паприкой и картофелем «Айдахо»', 270, 190, 285, 116, 8, 6, 10),
    (154, 'Шницель куриный с картофельным пюре', 250, 179, 269, 131, 5, 4, 17),
    (155, 'Индейка с гречкой и овощами', 260, 213, 319, 118, 10, 5, 8),
    (156, 'Курица терияки с грибами шиитаке и рисом', 250, 166, 249, 220, 8, 5, 11),
    (157, 'Люля-кебаб с картофелем «Айдахо»', 250, 238, NULL, 132, 8, 6, 11),
    (158, 'Паста орзо с говяжьим фаршем «болоньезе» и моцареллой', 250, 239, NULL, 140, 8, 7, 10),
    (98, 'Паста с песто и курицей в соусе бешамель', 225, 207, NULL, 224, 12, 11, 18),
    (159, 'Паста с курицей в сливочно-грибном соусе', 260, 213, 319, 177, 13, 7, 14),
    (160, 'Спагетти Диабло с колбасками в остром томатном соусе', 230, 173, 259, 153, 5, 8, 16),
    (109, 'Том Ям с курицей с рисом', 330, 240, 359, 78, 5, 3, 6),
    (161, 'Филе бедра цыплёнка в соусе карри и рисом', 250, 227, NULL, 167, 14, 5, 17),
    (162, 'Чесночная курица с лапшой и катык-соусом', 250, 227, NULL, 180, 9, 8, 18),
    (80, 'Греческий салат', 200, 193, 289, 115, 5, 7, 8),
    (55, 'Цезарь с курицей', 180, 219, 329, 173, 8, 12, 9),
    (163, 'Курица в грибном соусе с гречкой', 250, 166, 249, 173, 10, 5, 20),
    (129, 'Удон с курицей в соусе «Том-ям»', 220, 173, 259, 143, 9, 4, 19),
    (164, 'Орзо с лисичками, куриной грудкой и шпинатом', 250, 179, 269, 112, 9, 3, 13),
    (165, 'Паста «Болоньезе» с говядиной и курицей', 250, 194, NULL, 183, 10, 5, 20),
    (166, 'Паста «Карбонара»', 220, 179, 269, 155, 7, 11, 9),
    (167, 'Цыпленок том ям, с фузилли', 250, 252, NULL, 200, 14, 13, 7),
    (168, 'Паста с ветчиной и грибами', 250, 175, NULL, 177, 7, 6, 19);

-- Проверяем названия, чтобы не обновить другое блюдо при несовпадении ID в базе.
DO $$
DECLARE
    mismatch TEXT;
BEGIN
    SELECT string_agg(format('%s (%s)', c.dish_id, c.expected_title), ', ' ORDER BY c.dish_id)
    INTO mismatch
    FROM catalog_update c LEFT JOIN dishes d ON d.id = c.dish_id
    WHERE d.title IS DISTINCT FROM c.expected_title;

    IF mismatch IS NOT NULL THEN
        RAISE EXCEPTION 'Не совпадают блюда каталога: %', mismatch;
    END IF;
END $$;

UPDATE dishes d
SET weight = c.weight, price = c.price, shop_price = c.shop_price
FROM catalog_update c
WHERE d.id = c.dish_id;

INSERT INTO dish_nutrition_overrides (dish_id, calories, proteins, fats, carbohydrates)
SELECT dish_id, calories, proteins, fats, carbohydrates FROM catalog_update;

-- Семейные порции — только для конструктора. Даты продаж задаются отдельно в меню.
CREATE TEMP TABLE family_portions (
    title TEXT PRIMARY KEY,
    weight INTEGER NOT NULL,
    price NUMERIC(10, 2) NOT NULL,
    image TEXT
) ON COMMIT DROP;

INSERT INTO family_portions VALUES
    ('Отварная гречка', 500, 172, 'https://static.tildacdn.com/tila6461-3465-4536-a632-653366393165/grechka.png'),
    ('Отварные макароны', 500, 205, NULL),
    ('Картофельное пюре', 500, 180, NULL),
    ('Отварной рис', 500, 180, NULL),
    ('Отварной булгур', 500, 185, NULL),
    ('Картофель «Айдахо»', 500, 220, NULL),
    ('Удон с овощами в к/с соусе', 500, 210, NULL),
    ('Куриный гуляш с овощами', 500, 330, NULL),
    ('Жареные креветки', 500, 1450, 'https://static.tildacdn.com/tila6133-6164-4261-b165-323463636630/krevetki.png'),
    ('Куриная грудка гриль', 500, 490, NULL),
    ('Котлеты куриные', 500, 400, 'https://static.tildacdn.com/tila3433-3038-4232-a661-363630323662/kotlety.png');

DO $$
DECLARE
    duplicates TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM meal_types WHERE slug = 'large') THEN
        RAISE EXCEPTION 'Не найдена категория семейных порций (large)';
    END IF;

    SELECT string_agg(DISTINCT p.title, ', ' ORDER BY p.title) INTO duplicates
    FROM family_portions p JOIN dishes d ON lower(btrim(d.title)) = lower(p.title);

    IF duplicates IS NOT NULL THEN
        RAISE EXCEPTION 'Семейные порции уже есть в каталоге: %', duplicates;
    END IF;
END $$;

WITH inserted AS (
    INSERT INTO dishes (title, weight, price, image, in_program, in_constructor)
    SELECT title, weight, price,
           COALESCE(image, 'https://static.tildacdn.com/tild3366-3937-4263-b431-363364626561/000031________2.png'),
           FALSE, TRUE
    FROM family_portions
    RETURNING id
)
INSERT INTO dish_meal_types (dish_id, meal_type_id)
SELECT inserted.id, mt.id
FROM inserted CROSS JOIN meal_types mt
WHERE mt.slug = 'large';
