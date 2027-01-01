# The screen, for whoever changes it

Two looks draw the same desk. `bench` is the room (room/, kit/, kit.css) and opens by itself; `today` (views/, look.css, tools.css, jobs/*.css) is the way back: `?look=today`, or "the look without the room" among his colours.
This page is about the room. New work goes there and stands on the kit; the files of `today` are not a pattern.

## One rule for each part

| Part | File | Rule |
| --- | --- | --- |
| Door of the kit | kit.ts | A file of the room takes every part from here, and nothing else from kit/ |
| Style | kit.css | All css of the room, once flat for a page without WebGL; a colour is a part of the palette or its ink |
| Colours | kit/colours.ts | A file names a part ("touch", "bad"), never a colour |
| Sizes | kit/sizes.ts | Nothing he presses under 48 px, no word under 17 px, unless he sets the text smaller: `var(--small)`, never a fixed size (tests/small-text.test.ts) |
| Words | kit/words.ts | English and Korean in pairs; a job's own words stand in its face |
| Motion | kit/motion.ts | The page is at its new place at once and takes presses there; only bodies are still on their way |
| Light | kit/light.ts | One sun, upper left |
| Lens | kit/lens.ts | A front keeps its rectangle on the page at whatever depth it stands |
| Marble | kit/marble.ts | One open item is one marble; red open, blue not marked, pale come home, yellow ring in his hand or still being kept |
| Heap | kit/heap.ts | Too many for numbers: one marble each, never fewer; the plate under it opens it |
| Plate | kit/plate.ts | Height is age, one ring a week, and nothing else |
| Flag | kit/flag.ts, room/calls.ts | What calls for a pupil, in the order of the lesson, in the colour of the machine it leads to; at most three |
| Front | kit/tell.ts | A pupil has the same row at the same height on every machine: white and standing out wants him, sunk is settled, empty is nothing or not known |
| Doubts | room/doubts.ts | A section called done that is in doubt since takes the line under the name (`board.doubts`) |
| Shaft of days | room/days.ts, kit/days.css | What the LMS has since the homework was given, beside its lines: the floor is that lesson, each later day a shelf, below the floor what was worked on the day itself. It says what was read and as of when, never that something was not done, and ties no test to a line (`job.beside.evidence`) |
| Pre-study films | room/films.ts | What was read of the films (R97) is decided once, in `filmsSay`: at each line that asked for one a piece of film, dark with a film on it, blank without; the shaft and, on a phone, the head of the paper take the same words. It never says that none was uploaded |
| Button | kit/button.ts | Yellow and raised is pressed; off lies sunk and says why |
| Sheet, paper | kit/sheet.ts, kit/paper.ts | What he reads at work is real letters on paper, never a picture |
| Bodies | kit/parts.ts, shapes.ts, glass.ts, scene.ts | The only files that know three.js |
| Speed | kit/speed.ts | Only the graphics are judged, never a busy page; the room gives way in steps: coarser, still, drawn |
| Kept board | kept-day.ts, views/kept.ts, shell.ts | Without a server today's last board, only to look at; never another day's, and no word written about a pupil |
| Reading of results | reading.ts, views/reading.ts, `watch` in kit/clock.ts | What it says is decided once, from the row of the board (R94), for the sheet, the card, the clinic and the phone; the stopwatch moves where it stands, and nothing moves at rest |
| A "Save" cut short | `#cutOff` in job.ts, stand.ts, views/outcome.ts | A second press that waits and does not go ends in `#cutOff` with its reason, never by `#second = null` alone unless something else says it; the foot says it, the key offers itself again, and when he is elsewhere the card that tells of another pupil says it (tests/save-says.test.ts) |
| Stage | kit/stage.ts | Follows the page: an element with `data-b` gets a body behind its rectangle. The page never waits for it |
| Facts | room/door.ts | The only file of the room that looks outside |

## A new kind of job enters the room

1. Its face hangs in `jobs/` as ever (frame.ts). Without more it stands in the case as a plain box and works.
2. Its thing: `room/things/<name>.ts`, one `export default thing({ kind, stands, wide, high, body, shows, build })`. `tells` puts the rows of the pupils on its front (slats, lamps, slips or cards; `isAt` in room/calls.ts says how far each one is); `shows` turns what the day knows into plain data; `build` makes the solids from `k.box`, `k.disc`, `k.ball` and so on, in pixels, middle at 0,0, foot at `-h / 2`, front at depth 0. A state is read from the store, never from a press. Add one line to `room/things/all.ts`: the order there is its place.
3. Its page: `room/pages/<name>.ts` with `paper(job)` (on the sheet) and, if it helps, `machine(job)` (above the keys), `under: true` where the machine is a few large keys and lies under its paper, `beside(job, at)` for what stands on the bench beside both (below 1000 px it lies on the paper: `paper(job, s, at)`), and one line in `room/pages/all.ts`. The example is `room/pages/daily-record.ts`. Facts and presses come from the job's model through room/door.ts; every block of the view keeps its `data-n`, for by it the page knows what he has read.
4. The foot (Save, Send, what became of it) is the same in every tool; a page does not draw one.

## A new part of the kit

A body: one entry in `PARTS` and its depth in `DEEP` (kit/parts.ts), its flat drawing in kit.css under "Drawn". Then a small function in kit/ that gives the element with `data-b`, and its name in kit.ts.

## Not here

No word painted into a picture where he reads. Nothing is drawn at rest. No press is lost while something moves. A picture never says more than the store does: a marble waits at the gate until it is kept.

## Tests

`tests/kit.test.ts` counts raw colours, raw sizes, words and three.js outside the kit; its numbers may only fall. `tests/room.test.ts` holds the rules of the room.
Pictures and clicks come from a browser elsewhere, never this server: `tools/pc-browser.sh` in the task directory. `proof/days.mjs` is every state of the shaft of days at any size, and `typing`; `proof/room.mjs` is the walk of the room in Korean: pictures, a verdict and back, homework, print and record each to the end, the phone, words that are cut or leave their key, and the time of each press. Run all of it or name parts: `six looks plate homework print record phone kept bar`; `<part>:drawn` walks it as a computer without a graphics card shows it, and every picture is searched for black rows. `proof/kept.mjs` takes the server away from the real page. `proof/evening.mjs` walks a whole evening and the next lesson day on the real service, at both sizes, and reads its store at the end.
In the trial page `&six` gives six pupils six different evenings and a second part with two more, `&job=<kind>` gives a job its invented content and `&paper` lays one paper ready for print; without them the machines have little to say.
