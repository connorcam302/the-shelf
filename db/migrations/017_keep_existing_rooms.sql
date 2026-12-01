-- 017: new rooms start empty, but nobody's room empties under them.
--
-- From now on a person's room starts empty: no shelving units, furniture or decor until they add
-- them (EMPTY_ROOM_DESIGN in src/lib/room-design.ts), and an unsaved room is an empty one. Before
-- this, an unsaved room showed the furnished starting room with every shelving unit. Members who
-- never saved a room keep exactly that room, saved for them here (DEFAULT_ROOM_DESIGN as of 017).

INSERT INTO game_shelf.rooms (owner_id, design)
SELECT DISTINCT m.user_id, '{"version":2,"palette":{"trim":"#e7ddcb","floor":"#c4ad8c","curtain":"#9aa58b"},"walls":{"back":{"paint":"#daccb7","pattern":"plain"},"left":{"paint":"#d2c3ab","pattern":"plain"}},"openings":{"door":28.5,"window":11},"shelves":{"game":0,"film":19,"music":38},"decor":[{"id":"print-1","kind":"print","wall":"back","u":6,"v":11.4},{"id":"print-2","kind":"print","wall":"back","u":9.6,"v":11.9},{"id":"square-1","kind":"square","wall":"back","u":-5.4,"v":11.2}],"furniture":[{"id":"rug","kind":"rug","x":7.9,"z":6.4,"turn":0},{"id":"armchair","kind":"armchair","x":7.5,"z":0.7,"turn":0},{"id":"lamp","kind":"lamp","x":14.2,"z":0.6,"turn":0},{"id":"table","kind":"table","x":13.4,"z":3,"turn":0},{"id":"plant","kind":"plant","x":-5.6,"z":1.2,"turn":0},{"id":"guitar","kind":"guitar","x":47.4,"z":2.2,"turn":-0.2617993877991494}]}'::jsonb
FROM game_shelf.memberships m
WHERE NOT EXISTS (SELECT FROM game_shelf.rooms r WHERE r.owner_id = m.user_id);
