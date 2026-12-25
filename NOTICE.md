# Credits and notices

## Original app

Dalal Terminal is built on **Order Block Terminal** by Rohit Prasad and contributors:
https://github.com/rohitprasad-code/tredye-noti (from commit c3c9d17).

Its README states that the project is open source under the MIT licence. The `LICENSE` file in that
repository was empty at that commit, so this repository supplies the standard MIT text.

The original part is the Stocks page, the Edge report, Settings, the order-block engine, the backtests,
and the Upstox, Zerodha and Tredye connections. The market desk pages (Indices, Pulse, Charts, Strength,
Options, OI Flow, Liquidity, Radar, Calm Zone, Screeners and Day Trader), the request pacing, the start
scripts and the setup guide were added here.

## Day Trader rules

`src/desk/trader.js` follows rules adapted for NSE from **day-trader-skill** by Jake Schincariol:
https://github.com/Jakeschincariol/day-trader-skill (from commit 3d0f4ef). Its licence:

```text
MIT License

Copyright (c) 2026 Jake Schincariol

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Names

Zerodha, Kite, Upstox, Tredye and NSE belong to their owners. This project is not made, approved or
supported by any of them.
