-- 021: the wall clock is wall decor of its own, no longer part of the games shelving unit.
--
-- The clock used to be drawn with the games unit, hung above its right end, and the wall above
-- that unit was kept clear up to 9.2 units for it. It is now a decor piece (kind 'clock' in
-- src/lib/room-design.ts) that members can move to either wall, recolour or take down, and the
-- games unit keeps only the same 5.6 units clear as the film and music units.
--
-- So nobody's clock disappears, every saved room with a games unit gets a clock hung exactly
-- where it was drawn: 2.2 units right of the unit's centre, 7.6 up. That spot sat inside the
-- games unit's old reserved area, so no other decor can be there. Rooms already at the 20-piece
-- decor limit, or with a decor piece whose ID is already 'clock-1', are left as they are.

UPDATE game_shelf.rooms r
SET design = jsonb_set(r.design, '{decor}', COALESCE(r.design -> 'decor', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
  'id', 'clock-1', 'kind', 'clock', 'wall', 'back',
  'u', (r.design -> 'shelves' ->> 'game')::numeric + 2.2,
  'v', 7.6)))
WHERE jsonb_typeof(r.design -> 'shelves' -> 'game') = 'number'
  AND jsonb_array_length(COALESCE(r.design -> 'decor', '[]'::jsonb)) < 20
  AND NOT EXISTS (SELECT FROM jsonb_array_elements(COALESCE(r.design -> 'decor', '[]'::jsonb)) piece WHERE piece ->> 'id' = 'clock-1');
