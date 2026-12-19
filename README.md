# Firing Line

A lightweight aim trainer that runs in the browser. It has four drills built around tactical and extraction shooters such as Delta Force. There is no build step and no dependencies.

## Drills

- **Close quarters:** pop-up targets 6 to 16 m away that drop after 1.5 seconds. Head 150 points, body 100.
- **Long range:** one target at a time, 90 to 220 m out. Hold right mouse to scope in at 4x. The range shows over the target.
- **Tracking:** hold left mouse and stay on a strafing target. Score builds for every second on target.
- **Target switching:** five targets stay up until hit. Clear one and another appears.

Each run (30, 60 or 90 seconds) ends with score, accuracy, headshot rate and average time to kill. Best scores are saved per drill and run length in the browser's local storage.

## Run it

Open `index.html` in a desktop browser. If mouse capture is blocked when opening the file directly, serve the folder instead:

```
python3 -m http.server 8000
```

then visit `http://localhost:8000`.

## Settings

- **Sensitivity (cm per 360°) and mouse DPI** set how far the view turns.
- **Field of view** sets how much you see. It does not change the turn rate.
- **Aim mode:** capture the mouse like a game (pointer lock), or use the cursor.
- **Crosshair** style, colour and size.
- **Measure my DPI:** counts mouse movement over a distance you measure with a ruler, averages a few runs and fills in the DPI field. Set Windows pointer speed to 6 of 11 and turn off "Enhance pointer precision" first.

## Matching a game's sensitivity

Many shooters turn a fixed amount per mouse count, so you can convert a game's sensitivity to cm per 360°:

```
cm per 360 = (360 / degrees_per_count) * 2.54 / (sensitivity * DPI)
```

A third-party converter lists Delta Force at 0.01° per count at sensitivity 1, which works out to `91440 / (sensitivity * DPI)`. This is unverified and covers hipfire only, so check it with a ruler in game. Browsers can report mouse movement slightly differently from a game, so adjust the number until a full turn feels the same.

## Files

- `index.html` page markup
- `styles.css` styles
- `app.js` rendering, drills, scoring and settings

## Author

Seth Maisiri

## License

Released under the [MIT License](LICENSE).

## Notes

This project is not affiliated with or endorsed by the makers of Delta Force or any other game.
