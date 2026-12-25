# Setup guide

You need a computer with Windows, macOS or Linux, and about 10 minutes.

## 1. Install Node.js

Download the **LTS** version from [nodejs.org](https://nodejs.org) and install it with the default options. You need 22.5 or newer. To check, open a new terminal and run `node --version`.

## 2. Get the app

On the project's GitHub page press **Code**, then **Download ZIP**. Extract the ZIP to a folder you can find again. Do not run the app from inside the ZIP.

If you use git:

```bash
git clone https://github.com/SanketRepale/dalal-terminal.git
cd dalal-terminal
```

## 3. Try it with sample data

- **Windows:** double-click `start-demo.cmd`. If Windows shows a blue "protected your PC" box, press **More info**, then **Run anyway**. It appears for any script downloaded from the internet, and you can open the file in Notepad first to read it.
- **Mac or Linux:** open a terminal in the folder and run `./start.sh --demo`. If it says "permission denied", run `chmod +x start.sh` first.

The first start installs packages, which can take a few minutes. Your browser then opens http://localhost:4600. The prices are made up, and the pages say so.

Keep the black window open while you use the app. To stop, press **Ctrl+C** in it or close it.

## 4. Connect real prices

Stop the demo first. Start the app with `start.cmd` on Windows or `./start.sh` on Mac and Linux, and open http://localhost:4600/app/settings.

### Zerodha

This turns on every page. You need a Zerodha account. The app uses Zerodha's own Kite MCP server.

1. In **Settings**, find **Zerodha Kite MCP**. Leave the server address as it is and leave the token box empty.
2. Press **Login via Kite MCP**. Sign in on Zerodha's own page and allow access. The app never sees your password.
3. Return to Settings and press **Verify & Activate MCP**. The badge changes to connected.
4. Open **Indices**. The first load takes a while, because the app fetches a year of daily prices slowly to stay within Zerodha's limits. Later starts reuse what it saved.

Zerodha usually ends the sign-in each day. When pages say Zerodha is not connected, repeat steps 2 and 3.

### Upstox

This works for the Stocks page, alerts and the Edge report. The other pages need Zerodha.

1. Open [Upstox developer apps](https://account.upstox.com/developer/apps) and create an **Analytics Token**, which lasts a year.
2. In **Settings**, paste it under **One-Time Login** and press **Save 1-Year Token**.

To sign in daily instead, create an app there with the redirect address `http://localhost:4600/api/upstox/callback`, then enter its key and secret in Settings and press **Save & Login with Upstox**.

### Tredye

This is optional, and the app works without it. If you have an account, copy `.env.example` to `.env` and fill in the `TREDYE_` lines.

## 5. Set your own limits

Open **Day Trader**, enter your capital, the most you will lose on a trade and in a day, and press **Save**. The numbers there before you save are only examples.

## Keep your details private

- Your tokens are saved in a file named `.env`, and your prices, alerts and trade notes in the `data` folder. Both stay on your computer, and git ignores them.
- Never share `.env` or `data`, and never paste a token into an issue or a chat. Check screenshots of Settings before you post them.
- The app answers only on your own computer. Do not open port 4600 to the internet.
- If a token leaks, cancel it on your broker's site and create a new one.

## Common problems

| What you see | What to do |
| --- | --- |
| "Node.js is not installed" | Install it (step 1), then open a new window and start again. |
| "This app needs Node.js 22.5 or newer" | Install the current LTS version over the old one. |
| "Something is already running" | The app is already open. Use that window, or close it first. |
| `EADDRINUSE` or another program uses port 4600 | Copy `.env.example` to `.env`, change `PORT=4600` to `PORT=4700`, and open http://localhost:4700. For the Upstox daily sign-in, change the redirect address too. |
| "Zerodha is limiting requests" | Wait. The app tries again by itself at the time shown. Close other tools that use the same Kite connection. |
| Pages are empty after the first start | Price history is still loading. Strength and Calm Zone fill first. The RSI screener starts only after you open it and takes longest. |
| Prices do not move | The market is open from 9:15 AM to 3:30 PM India time on trading days. At other times you see the last close. |
| The browser does not open | Go to http://localhost:4600 yourself. |

## Update

With git, stop the app, run `git pull`, then `npm ci`, and start it again. With a ZIP, extract the new version to a new folder and copy your `.env` file and `data` folder into it.

## Run it all the time on a Mac

Run the terminal continuously: it starts at login and launchd restarts it within seconds if it crashes or is killed (at most once every 15 s, so a crash loop cannot spin). On a restart (`SIGTERM`) or Ctrl-C it closes its broker feeds properly before exiting, so the broker frees the connection at once rather than holding it as a dropped one.

1. Copy `scripts/com.dalal-terminal.plist.example` to `~/Library/LaunchAgents/com.dalal-terminal.plist`.
2. Replace `/path/to/dalal-terminal` with your checkout's path (and the node path if `command -v node` differs).
3. Stop any server you started by hand (port 4600 must be free), then load it:
   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dalal-terminal.plist
   ```

| Task | Command |
| :--- | :--- |
| Status (state, pid, restarts) | `launchctl print gui/$(id -u)/com.dalal-terminal` |
| Restart (e.g. to load new server code) | `launchctl kickstart -k gui/$(id -u)/com.dalal-terminal` |
| Stop and unload | `launchctl bootout gui/$(id -u)/com.dalal-terminal` |
| Logs | `tail -f data/service.out.log data/service.err.log` |

Today's live candles are saved in `data/live-candles/`, so a restart picks up where it left off without re-fetching the day from Upstox.
