-- Все семейные порции из каталога 007 доступны каждый день четырёхнедельного цикла.
-- Исключения на конкретные даты и существующие строки меню не меняются.
DO $$
DECLARE
    family_titles CONSTANT TEXT[] := ARRAY[
        'Отварная гречка', 'Отварные макароны', 'Картофельное пюре',
        'Отварной рис', 'Отварной булгур', 'Картофель «Айдахо»',
        'Удон с овощами в к/с соусе', 'Куриный гуляш с овощами',
        'Жареные креветки', 'Куриная грудка гриль', 'Котлеты куриные'
    ];
    family_ids INTEGER[];
    matched_titles INTEGER;
BEGIN
    SELECT array_agg(d.id), count(DISTINCT d.title)
    INTO family_ids, matched_titles
    FROM dishes d
    WHERE d.title = ANY(family_titles)
      AND constructor_dish_problem(d.id) IS NULL
      AND EXISTS (
          SELECT 1 FROM dish_meal_types dmt
          JOIN meal_types mt ON mt.id = dmt.meal_type_id
          WHERE dmt.dish_id = d.id AND mt.slug = 'large'
      );

    IF matched_titles <> cardinality(family_titles) OR cardinality(family_ids) <> cardinality(family_titles) THEN
        RAISE EXCEPTION 'Не удалось однозначно определить все 11 семейных порций для постоянного меню';
    END IF;

    INSERT INTO constructor_menu (city_id, week_number, day_of_week, dish_id, comment)
    SELECT NULL, w.week_number, dw.day_of_week, f.dish_id, 'постоянное меню конструктора'
    FROM unnest(family_ids) AS f(dish_id)
    CROSS JOIN generate_series(1, 4) AS w(week_number)
    CROSS JOIN generate_series(1, 7) AS dw(day_of_week)
    ON CONFLICT ((COALESCE(city_id, 0)), week_number, day_of_week, dish_id) DO NOTHING;
END $$;
