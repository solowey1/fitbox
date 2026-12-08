-- КБЖУ готового блюда на 100 г хранится отдельно от фактического состава.
CREATE TABLE dish_nutrition_overrides (
    dish_id INTEGER PRIMARY KEY REFERENCES dishes(id) ON DELETE CASCADE,
    calories NUMERIC(6, 2) NOT NULL CHECK (calories >= 0),
    proteins NUMERIC(6, 2) NOT NULL CHECK (proteins >= 0),
    fats NUMERIC(6, 2) NOT NULL CHECK (fats >= 0),
    carbohydrates NUMERIC(6, 2) NOT NULL CHECK (carbohydrates >= 0)
);

COMMENT ON TABLE dish_nutrition_overrides IS
'Заданное КБЖУ на 100 г готового блюда. Имеет приоритет перед расчётом по ингредиентам.';

-- Пересчёт итогов программы использует заданное КБЖУ готового блюда и его каталожный вес.
-- Для остальных блюд расчёт остаётся по рецептуре, как в миграции 003.
CREATE OR REPLACE FUNCTION recalculate_program_nutrition()
RETURNS TABLE(
    program_id INTEGER,
    program_title VARCHAR,
    calories_from INTEGER,
    calories_to INTEGER,
    proteins INTEGER,
    fats INTEGER,
    carbohydrates INTEGER,
    updated BOOLEAN
) AS $$
DECLARE
    program_record RECORD;
    dish_stats RECORD;
BEGIN
    FOR program_record IN
        SELECT id, title, COALESCE(portion_coefficient, 1.0) AS coefficient
        FROM nutrition_programs ORDER BY id
    LOOP
        SELECT MIN(daily_calories)::INTEGER AS min_cal,
               MAX(daily_calories)::INTEGER AS max_cal,
               ROUND(AVG(daily_proteins))::INTEGER AS avg_prot,
               ROUND(AVG(daily_fats))::INTEGER AS avg_fat,
               ROUND(AVG(daily_carbohydrates))::INTEGER AS avg_carb
        INTO dish_stats
        FROM (
            SELECT SUM(COALESCE(o.calories * d.weight / 100, recipe.calories, 0)) * program_record.coefficient AS daily_calories,
                   SUM(COALESCE(o.proteins * d.weight / 100, recipe.proteins, 0)) * program_record.coefficient AS daily_proteins,
                   SUM(COALESCE(o.fats * d.weight / 100, recipe.fats, 0)) * program_record.coefficient AS daily_fats,
                   SUM(COALESCE(o.carbohydrates * d.weight / 100, recipe.carbohydrates, 0)) * program_record.coefficient AS daily_carbohydrates
            FROM nutrition_program_dishes npd
            JOIN dishes d ON d.id = npd.dish_id
            LEFT JOIN dish_nutrition_overrides o ON o.dish_id = d.id
            LEFT JOIN LATERAL (
                SELECT SUM(i.calories * di.quantity / 100) AS calories,
                       SUM(i.proteins * di.quantity / 100) AS proteins,
                       SUM(i.fats * di.quantity / 100) AS fats,
                       SUM(i.carbohydrates * di.quantity / 100) AS carbohydrates
                FROM dish_ingredients di
                JOIN ingredients i ON i.id = di.ingredient_id
                WHERE di.dish_id = d.id AND (o.dish_id IS NULL OR d.weight IS NULL)
            ) recipe ON TRUE
            WHERE npd.nutrition_program_id = program_record.id AND d.in_program
            GROUP BY npd.day_of_week, npd.week_number
        ) daily_stats;

        IF dish_stats.min_cal IS NOT NULL THEN
            UPDATE nutrition_programs
            SET data = jsonb_build_object(
                'calories_from', dish_stats.min_cal,
                'calories_to', dish_stats.max_cal,
                'proteins', dish_stats.avg_prot,
                'fats', dish_stats.avg_fat,
                'carbohydrates', dish_stats.avg_carb
            )
            WHERE id = program_record.id;

            RETURN QUERY SELECT program_record.id, program_record.title, dish_stats.min_cal,
                dish_stats.max_cal, dish_stats.avg_prot, dish_stats.avg_fat, dish_stats.avg_carb, TRUE;
        ELSE
            RETURN QUERY SELECT program_record.id, program_record.title, 0, 0, 0, 0, 0, FALSE;
        END IF;
    END LOOP;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION recalculate_program_nutrition() IS
'Пересчитывает питательность программ по заданному КБЖУ блюд, иначе по рецептуре.';
