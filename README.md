# TRIO

Pick your favorite of three, then guess your friends' picks. Most points wins!
This version runs on its own website, so everyone plays from their own phone or
computer with just a game code. No accounts or sign-ins for players.

## Put it online for free (Render)

There are 14 files: `index.html`, `server.js`, `package.json`, `render.yaml`, `README.md`,
`manifest.webmanifest`, `sw.js`, four icon pictures (`icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`, `apple-touch-icon.png`), and the three songs
(`music1.m4a`, `music2.m4a`, `music3.m4a`).

1. Make a free account at github.com (or gitlab.com).
2. Create a new **public** repository named `trio`.
3. Choose **Add file → Upload files**, add all 14 files, and tap **Commit changes**.
4. Make a free account at render.com and sign in with GitHub (or GitLab).
5. Choose **New → Blueprint**, pick the `trio` repository, and tap **Apply**.
6. Wait until it says **Live**, then open the link it shows, like
   `https://trio-xxxx.onrender.com`. Share that link with everyone.

The free plan naps after about 15 minutes with nobody on it. The first visit
after a nap can take up to a minute, then it's quick. Open it yourself a few
minutes before you play.

## Install it like an app

- iPhone or iPad: open your TRIO link in Safari, tap Share, then **Add to Home Screen**.
- Android or a computer: tap **Install TRIO** on the home screen, or choose **Install app** in the browser menu.

## Good to know

- Works on phones, laptops, and Chromebooks together, up to 25 players.
- If the host's computer sleeps or closes, another player takes over automatically and the game keeps going.
- If a school network blocks live connections, TRIO switches to a plain-web backup by itself.
- Games are cleared after 24 hours, or when the server restarts or naps.
- Anyone with your link can start or join a game.

## Run it on your own computer

With Node.js 18 or newer, open this folder in a terminal and run `npm install`,
then `npm start`. Open http://localhost:3000. Devices on the same Wi-Fi can join
with your computer's local address, like http://192.168.1.20:3000.
