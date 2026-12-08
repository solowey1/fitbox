-- Меняем только название категории. Слаг и связи блюд остаются прежними.
UPDATE meal_types
SET title = 'Семейные порции'
WHERE slug = 'large' AND title IS DISTINCT FROM 'Семейные порции';
