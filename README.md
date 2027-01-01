# Project ALFA home page

A single page built around a live 3D view of Thane, made from the `Thane_City_v0.6` Blender model.

## Run it

Double-click `index.html`, or start the local server (needs Node):

```
node tools/serve.js
```

Then open http://127.0.0.1:5178. The live 3D view loads Three.js from cdn.jsdelivr.net, so it needs
a connection. Without one the page still shows stills, the film and the sign-up form.

## What is on the page

| Part | What a visitor can do |
|---|---|
| Hero | See the city in 3D, join, or start the cargo flight |
| Cargo flight | Scroll through seven stops; the camera follows the film's own camera positions |
| Explore | Turn and zoom the city, raise the water, toggle layers, pin a problem, copy a link to the view |
| Film | Play all 17 shots, jump between them, stand at any shot in 3D |
| Themes, roles, process | Find where they fit |
| Join | Write a ready-made email to ALFA |

## Files

```
index.html          page and text
css/styles.css      theme (colours and type follow the reference profile page)
js/main.js          page behaviour
js/city.js          3D engine
js/city-core.js     generated: buildings, terrain, camera shots
js/city-detail.js   generated: roads, bridges, trees, vehicles
assets/             film (720p), shot stills, link preview image
tools/              data builder, film re-encoder, local server
```

## Rebuild the city data

Unzip `Thane_City_v0.6.zip`, then (Python 3.14 or newer, with numpy and Pillow; Blender is not needed):

```
python tools/build_city.py <path to Thane_City_v0.6> .
```

To re-encode the film on Windows:

```
powershell -File tools/transcode.ps1 -Source <reference mp4> -OutDir assets
```

## Things to know before publishing

- **Sign-ups are not collected.** The form opens the visitor's email app, addressed to
  response@thealfaproject.org. Check that the address is live, or connect a real form service.
- **Pins stay in the visitor's browser.** Nobody else sees them until there is a server.
- **The water slider is not a flood forecast.** It marks ground below a flat level in the model.
- **The cargo line is schematic.** `Thane_hero_cargo.blend` is not in the zip, so routes were traced
  from the camera positions, and the creek bridge, rail and vehicles are simple stand-ins.
- **Link previews need a full address.** After hosting, change `og:image` in `index.html` to
  `https://your-domain/assets/share-card.jpg`.
- **Keep the data credit.** The model uses OpenStreetMap and Overture Maps data (ODbL) and the
  Copernicus GLO-30 terrain, all of which require credit. It is in the footer and under the map.
  Check the wording against the current licences, and that you have the right to publish the film.
