/**
 * Published prices of air conditioners in Egypt, EGP. Every row is copied from the page of its source; nothing is
 * filled in for types that dealers only price after a survey (VRF, packaged, air handlers, fan coils, chillers).
 */
export type MarketType = 'wall' | 'concealed' | 'cassette' | 'floor';
export interface PriceSource {
  name: string;
  url: string;
  /** Date the page gives for its prices. */
  date: string;
  vatIncluded: boolean;
}
export interface MarketUnit {
  id: string;
  brand: string;
  model: string;
  type: MarketType;
  /** Nominal "HP" of the Egyptian market. */
  hp: number;
  btuh: number;
  heatPump: boolean;
  inverter: boolean;
  /** EGP for the indoor and outdoor unit together; low = high for a single price. */
  low: number;
  high: number;
  vatIncluded: boolean;
  date: string;
  source: string;
  url: string;
}

export const PRICE_SOURCES = {
  shora: { name: 'El-Shora', url: 'https://www.el-shora.com/carrier-prices', date: '2026-12-20', vatIncluded: true },
  shoraMidea: { name: 'El-Shora', url: 'https://www.el-shora.com/midea-prices', date: '2026-12-20', vatIncluded: true },
  alalamia: { name: 'Al Alamia', url: 'https://alalamiaa.com/%D8%A7%D8%B3%D8%B9%D8%A7%D8%B1-%D8%A7%D9%84%D8%AA%D9%83%D9%8A%D9%8A%D9%81%D8%A7%D8%AA-%D8%A7%D9%84%D9%8A%D9%88%D9%85-%D9%81%D9%8A-%D9%85%D8%B5%D8%B1/', date: '2026-09-23', vatIncluded: true },
  dawlia: { name: 'Eldawlia Group', url: 'https://eldawliagroup.com/%D8%A7%D8%B3%D8%B9%D8%A7%D8%B1-%D8%A7%D9%84%D8%AA%D9%83%D9%8A%D9%8A%D9%81-%D8%A7%D9%84%D9%83%D9%88%D9%86%D8%B3%D9%8A%D9%84%D8%AF-%D9%81%D9%8A-%D9%85%D8%B5%D8%B1/', date: '2026-10-21', vatIncluded: true },
  elfath: { name: 'Elfath Stores', url: 'https://elfathstores.com/%D8%B3%D8%B9%D8%B1-%D8%AA%D9%83%D9%8A%D9%8A%D9%81-%D9%83%D9%88%D9%86%D8%B3%D9%8A%D9%84%D8%AF-%D9%83%D8%A7%D8%B1%D9%8A%D8%B1-%D9%81%D9%8A-%D9%85%D8%B5%D8%B1/', date: '2026-08-30', vatIncluded: true }
} satisfies Record<string, PriceSource>;

/** Nominal cooling capacity of the market sizes, Btu/h. */
export const HP_BTUH: readonly (readonly [hp: number, btuh: number])[] = [[1.5, 12000], [2.25, 18000], [3, 24000], [4, 30000], [5, 36000], [6, 48000], [7.5, 60000]];
export const btuhOfHp = (hp: number): number => HP_BTUH.find((r) => r[0] === hp)?.[1] ?? hp * 8000;

// brand | model | type | C cool only, H heat pump, i = inverter | hp:price[-high] ...
const ROWS: Record<keyof typeof PRICE_SOURCES, string> = {
  shora: `
Carrier|X Cool New|wall|C|1.5:21999 2.25:32964 3:44053
Carrier|X Cool New|wall|H|1.5:24909 2.25:35819 3:43900
Carrier|X Cool Inverter|wall|Ci|1.5:28652 2.25:42770 3:48563
Carrier|X Cool Inverter|wall|Hi|1.5:31242 2.25:46249 3:52515
Carrier|Optimax Pro|wall|C|1.5:23440
Carrier|Optimax Pro|wall|H|1.5:25171 4:76460 5:87850
Carrier|Optimax Inverter|wall|Hi|4:85940 5:98750
Carrier|Classicool Pro|concealed|H|1.5:36399 2.25:45999 3:56999 4:71276 5:84494 6:113836 7.5:125665
Carrier|Classicool Inverter|concealed|Hi|2.25:56498 3:68453 5:100974 6:130913 7.5:144473
Carrier|Climax Inverter|concealed|Hi|2.25:56999 3:68453 4:88741 5:101944 6:130913 7.5:144473
Carrier|Decor Inverter|cassette|Hi|5:119070 6:130940
Carrier|Elegant Pro|floor|H|5:103825
Carrier|Elegant Pro|floor|C|7.5:131840
Carrier|Elegant Inverter|floor|Hi|7.5:151455`,
  shoraMidea: `
Midea|Xtreme Pro|wall|C|1.5:19200 2.25:30899 3:41643
Midea|Xtreme Pro|wall|H|1.5:22012 2.25:33789 3:40451
Midea|Mission Pro|wall|C|1.5:20453
Midea|Mission Pro|wall|H|4:70235 5:80690
Midea|Mission Inverter|wall|Ci|2.25:32883
Midea|Mission Inverter|wall|Hi|4:78725 5:90495
Midea|Eco Master|wall|Ci|1.5:25953 2.25:38594 3:43872
Midea|Eco Master|wall|Hi|1.5:28366 2.25:41782 3:47471`,
  alalamia: `
Sharp|Standard|wall|C|1.5:23999-25999 2.25:32999
Sharp|Standard|wall|H|1.5:28999
Sharp|Inverter|wall|Hi|1.5:32999 2.25:46749 3:53999-54249
Tornado|Standard|wall|C|1.5:20499-23699 2.25:30699 3:34999
Tornado|Standard|wall|H|2.25:32499 3:37599
Tornado|Inverter|wall|Hi|1.5:27999
Tornado|Floor standing|floor|H|5:91690 7.5:122300
LG|New Hero|wall|C|1.5:21899 2.25:30499
LG|New Hero|wall|H|1.5:22499 3:40099
LG|Dual Inverter|wall|Ci|1.5:30499
LG|Dual Inverter|wall|Hi|1.5:30799 2.25:45599 3:53699
LG|Concealed Inverter|concealed|Hi|2.25:58499 7.5:155000
Haier|Smart Cool|wall|C|1.5:19999 2.25:29999 3:36999
Haier|Smart UV|wall|H|2.25:34499 3:40249
Haier|Inverter|wall|Ci|1.5:21499
Haier|Inverter|wall|Hi|1.5:24999 3:47499
Fresh|Turbo|wall|C|1.5:18299 2.25:29999 3:36499
Fresh|Turbo|wall|H|1.5:21499
Fresh|Smart Inverter|wall|Hi|2.25:35999 3:41499
Free Air|Split|wall|C|1.5:16999 2.25:26499 3:32499
Free Air|Split|wall|H|3:34999
Free Air|Inverter|wall|Hi|1.5:20499 2.25:28499
Hisense|Inverter|wall|Hi|1.5:27500 2.25:39999
Gree|Pioneer Inverter|wall|Hi|1.5:27499 2.25:42300 3:46000`,
  dawlia: `
Carrier|Classicool Pro|concealed|H|3:68500-73500 4:72500-82500 5:94500-95500
Carrier|Classicool Inverter|concealed|Hi|5:108500-118000`,
  elfath: `
Carrier|QDMT|concealed|H|2.25:53655 3:64385 4:82705 5:95055 6:124335 7.5:137300
Carrier|QDMT DC Inverter|concealed|Hi|2.25:64300 3:74085 5:109270 6:143050 7.5:157860`
};

export const MARKET_UNITS: readonly MarketUnit[] = (Object.keys(ROWS) as (keyof typeof PRICE_SOURCES)[]).flatMap((key) =>
  ROWS[key].trim().split('\n').flatMap((line) => {
    const [brand, model, type, mode, prices] = line.split('|');
    const src = PRICE_SOURCES[key];
    return prices.split(' ').map((q) => {
      const [hpText, price] = q.split(':');
      const [low, high] = price.split('-').map(Number);
      const hp = Number(hpText);
      return { id: `${key}|${brand}|${model}|${mode}|${hp}`, brand, model, type: type as MarketType, hp, btuh: btuhOfHp(hp), heatPump: mode[0] === 'H', inverter: mode.endsWith('i'), low, high: high ?? low, vatIncluded: src.vatIncluded, date: src.date, source: src.name, url: src.url };
    });
  })
);
