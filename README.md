# Dalal Terminal

A free, open source dashboard for the Indian stock market that runs on your own computer. It shows order flow, order blocks, option chains and day-trading setups for about 218 NSE F&O stocks and five indices (Nifty 50, Bank Nifty, Sensex, Fin Nifty and Midcap Select).

- **Your data stays with you.** The app runs at `localhost`, and nothing is sent to the makers of this project. Your broker login is saved only on your computer.
- **It never places orders.** It reads prices and shows them. You trade in your broker's own app.
- **Try it without an account.** Sample data is built in.

![Indices page with sample data](docs/preview-indices.jpg)

## Start in three steps

1. Install the **LTS** version of [Node.js](https://nodejs.org) (22.5 or newer).
2. Download this project: press **Code**, then **Download ZIP**, and extract it. Or run `git clone https://github.com/SanketRepale/dalal-terminal.git`.
3. Start it with sample data:
   - **Windows:** double-click `start-demo.cmd`.
   - **Mac or Linux:** open a terminal in the folder and run `./start.sh --demo`.

The first start installs what the app needs, which can take a few minutes. Your browser then opens http://localhost:4600.

For real prices, use `start.cmd` or `./start.sh` and connect your broker. The **[setup guide](docs/SETUP.md)** goes through it step by step and covers common problems.

## Which broker do I need?

| | Zerodha | Upstox |
| --- | --- | --- |
| Stocks page, alerts and Edge report | Yes | Yes |
| Indices, Pulse, Charts, Strength, Options, OI Flow, Liquidity, Radar, Calm Zone, Screeners, Day Trader | Yes | No |
| How prices arrive | Asked for every few seconds | Live stream |
| How you connect | Sign in through Kite, usually once a day | A one-year token, or a daily sign-in |

## Pages

| Page | What it shows |
| --- | --- |
| **Stocks** | About 218 F&O stocks ranked by order flow, with order blocks |
| **Indices** | Five indices with buy and sell zones, futures, and an option chain chart for each |
| **Pulse** | Market breadth, sectors and what is moving now |
| **Day Trader** | Setups, entries, stops, position size and your own daily limits |
| **Charts** | Candles with zones and volume by price |
| **Strength** | Which stocks and sectors are stronger or weaker than the market |
| **Options** | Option chain, open interest by strike, put-call ratio, max pain and implied volatility |
| **OI Flow** | How open interest changed through the day |
| **Liquidity and Radar** | Price levels where orders may be waiting |
| **Calm Zone** | Stocks trading in an unusually narrow range |
| **Screeners** | Ready-made filters, including RSI |
| **Edge** | What price did after each past alert |
| **Settings** | Broker connection, alert rules and display |

![Stocks page](docs/preview-dark.jpg)

![Day Trader page with sample data](docs/preview-day-trader.jpg)

## Good to know

- Prices need a broker account. Brokers have their own terms, fees and request limits, and the app slows itself down when Zerodha limits requests.
- With Zerodha, buying and selling volume is estimated from price moves, because the connection does not give every trade.
- The Day Trader limits are examples. Set your own before you rely on any size it works out.
- The index option signal **lost money in testing**. The page says so wherever the signal appears.

## For developers

| Command | What it does |
| --- | --- |
| `npm start` | Start with your broker connection |
| `npm run demo` | Start with sample data |
| `npm test` | Run the tests |
| `npm run backtest:ob` | Test the order-block rules on past prices |

The app is plain JavaScript on Node.js and Express. `src/desk` holds the market desk, `src/engine` the order-block engine, and `src/zerodha` and `src/upstox` the broker connections. How the Stocks page ranks and scores is in [How it works](docs/HOW_IT_WORKS.md).

Issues and pull requests are welcome. Run `npm test` first, and never include a token, your `.env` file or anything from `data/`.

## Not financial advice

This is a tool for research and learning. Most people who day trade lose money. Prices can be late or wrong, so check them with your broker before you act.

## Licence and credits

[MIT](LICENSE). Built on [Order Block Terminal](https://github.com/rohitprasad-code/tredye-noti) by Rohit Prasad and contributors, with Day Trader rules adapted from [day-trader-skill](https://github.com/Jakeschincariol/day-trader-skill) by Jake Schincariol. See [NOTICE.md](NOTICE.md). Not made or approved by Zerodha, Upstox, Tredye or NSE.
