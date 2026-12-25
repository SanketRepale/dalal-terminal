/* Adds the market desk pages to the side rail, on every page that has one. */
(function () {
  var LINKS = [
    ['indices', 'Indices', 'M4 20V10M10 20V4M16 20v-8M22 20H2'],
    ['pulse', 'Pulse', 'M2 12h5l3-8 4 16 3-8h5'],
    ['trader', 'Day Trader', 'M12 3v3M12 18v3M3 12h3M18 12h3M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10z'],
    ['charts', 'Charts', 'M7 3v4M7 15v5M5 7h4v8H5zM17 4v5M17 15v5M15 9h4v6h-4z'],
    ['strength', 'Strength', 'M4 18l5-6 4 3 7-9M15 6h5v5'],
    ['options', 'Options', 'M3 18h7l8-12M14 6h4v4M3 21h18'],
    ['oi-flow', 'OI Flow', 'M4 7h11M4 12h16M4 17h7'],
    ['liquidity', 'Liquidity', 'M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z'],
    ['radar', 'Radar', 'M12 2l9 6.500-3.500 11h-11L3 8.500zM12 7l4.500 3.200-1.700 5.300h-5.600L7.500 10.200z'],
    ['calm', 'Calm Zone', 'M2 9c3-3 5-3 8 0s6 3 12 0M2 16c3-3 5-3 8 0s6 3 12 0'],
    ['screeners', 'Screeners', 'M3 5h18l-7 8v6l-4 2v-8z'],
  ];
  function add() {
    var home = document.querySelector('#obSideRail .rail-top a.rail-item[href="/app/orderblock"]');
    if (!home || document.querySelector('#obSideRail a[href="/app/pulse"]')) return;
    var html = LINKS.map(function (l) {
      var on = location.pathname === '/app/' + l[0];
      return '<a href="/app/' + l[0] + '" class="rail-item' + (on ? ' active' : '') + '" title="' + l[1] + '" data-tip="' + l[1] + '"><span class="rail-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + l[2] + '"></path></svg></span><span class="rail-lbl">' + l[1] + '</span></a>';
    }).join('');
    home.insertAdjacentHTML('afterend', html);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
  else add();
})();
