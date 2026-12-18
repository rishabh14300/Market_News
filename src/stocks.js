// NSE F&O stocks the bot recognises by name, ticker or common nickname.
// Format: [NSE symbol, display name, extra aliases separated by "|"].
// Every symbol here was checked against Yahoo Finance (<SYMBOL>.NS) when added.
// The ticker itself and the cleaned display name are added as aliases automatically,
// except tickers that are everyday English words (see NOT_ALIASES).
const RAW = [
  ["ADANIENT", "Adani Enterprises", "adani|adani ent"], ["ADANIPORTS", "Adani Ports", "adani port"],
  ["ADANIGREEN", "Adani Green Energy", "adani green"], ["ADANIPOWER", "Adani Power", ""],
  ["ADANIENSOL", "Adani Energy Solutions", "adani energy"], ["APOLLOHOSP", "Apollo Hospitals", "apollo hospital"],
  ["ASIANPAINT", "Asian Paints", "asian paint"], ["AXISBANK", "Axis Bank", "axis"],
  ["BAJAJ-AUTO", "Bajaj Auto", "bajajauto"], ["BAJAJFINSV", "Bajaj Finserv", ""],
  ["BPCL", "Bharat Petroleum", ""], ["BRITANNIA", "Britannia", ""], ["CIPLA", "Cipla", ""],
  ["COALINDIA", "Coal India", ""], ["DIVISLAB", "Divi's Laboratories", "divis lab|divis"],
  ["DRREDDY", "Dr Reddy's Laboratories", "dr reddy|dr reddys|drreddys"], ["EICHERMOT", "Eicher Motors", "eicher|royal enfield"],
  ["GRASIM", "Grasim", ""], ["HCLTECH", "HCL Technologies", "hcl tech|hcl"], ["HDFCLIFE", "HDFC Life", ""],
  ["HEROMOTOCO", "Hero MotoCorp", "hero motocorp|hero moto"], ["HINDALCO", "Hindalco", ""],
  ["HINDUNILVR", "Hindustan Unilever", "hul"], ["INDUSINDBK", "IndusInd Bank", "indusind"],
  ["JSWSTEEL", "JSW Steel", ""], ["KOTAKBANK", "Kotak Mahindra Bank", "kotak|kotak bank"],
  ["M&M", "Mahindra & Mahindra", "mahindra|mahindra and mahindra|m and m"], ["NESTLEIND", "Nestle India", "nestle"],
  ["NTPC", "NTPC", ""], ["ONGC", "ONGC", ""], ["POWERGRID", "Power Grid", ""], ["SBILIFE", "SBI Life", ""],
  ["SHRIRAMFIN", "Shriram Finance", "shriram"], ["TATACONSUM", "Tata Consumer", "tata consumer products"],
  ["TECHM", "Tech Mahindra", ""], ["TITAN", "Titan", ""], ["ULTRACEMCO", "UltraTech Cement", "ultratech"],
  ["TRENT", "Trent", ""], ["BEL", "Bharat Electronics", ""], ["JIOFIN", "Jio Financial Services", "jio financial|jio finance"],
  ["ETERNAL", "Eternal (Zomato)", "zomato|eternal ltd"], ["TMPV", "Tata Motors", "tata motors|tatamotors|tata motor"],
  ["HDFCAMC", "HDFC AMC", ""], ["ICICIGI", "ICICI Lombard", ""], ["SBICARD", "SBI Card", "sbi cards"],
  ["BANKBARODA", "Bank of Baroda", ""], ["BANKINDIA", "Bank of India", "boi"], ["PNB", "Punjab National Bank", ""], ["CANBK", "Canara Bank", ""],
  ["UNIONBANK", "Union Bank of India", "union bank"], ["INDIANB", "Indian Bank", ""], ["FEDERALBNK", "Federal Bank", ""],
  ["IDFCFIRSTB", "IDFC First Bank", "idfc first|idfc bank"], ["AUBANK", "AU Small Finance Bank", "au bank"],
  ["BANDHANBNK", "Bandhan Bank", "bandhan"], ["YESBANK", "Yes Bank", ""], ["RBLBANK", "RBL Bank", ""],
  ["IDEA", "Vodafone Idea", "vodafone|voda idea"], ["INDUSTOWER", "Indus Towers", ""], ["TATAPOWER", "Tata Power", ""],
  ["TATACOMM", "Tata Communications", ""], ["TATAELXSI", "Tata Elxsi", ""], ["TATACHEM", "Tata Chemicals", ""],
  ["VEDL", "Vedanta", ""], ["NMDC", "NMDC", ""], ["SAIL", "SAIL", "steel authority of india|sail share|sail stock"],
  ["NATIONALUM", "National Aluminium", "nalco"], ["HINDZINC", "Hindustan Zinc", ""],
  ["JINDALSTEL", "Jindal Steel", "jindal steel and power|jspl"], ["IOC", "Indian Oil", "indian oil corporation"],
  ["GAIL", "GAIL", ""], ["HINDPETRO", "HPCL", "hindustan petroleum"], ["PETRONET", "Petronet LNG", ""],
  ["OIL", "Oil India", ""], ["IGL", "Indraprastha Gas", ""], ["MGL", "Mahanagar Gas", ""],
  ["LICI", "LIC", "life insurance corporation"], ["IRCTC", "IRCTC", ""], ["IRFC", "IRFC", ""], ["RVNL", "Rail Vikas Nigam", ""],
  ["HAL", "Hindustan Aeronautics", ""], ["BHEL", "BHEL", ""], ["RECLTD", "REC", "rec limited|rec ltd"],
  ["PFC", "Power Finance Corporation", ""], ["NHPC", "NHPC", ""], ["TORNTPOWER", "Torrent Power", ""],
  ["TORNTPHARM", "Torrent Pharma", ""], ["CHOLAFIN", "Cholamandalam Finance", "chola|cholamandalam"],
  ["MUTHOOTFIN", "Muthoot Finance", "muthoot"], ["MANAPPURAM", "Manappuram Finance", ""],
  ["LICHSGFIN", "LIC Housing Finance", "lic housing"], ["M&MFIN", "Mahindra Finance", "m&m finance"],
  ["LTF", "L&T Finance", "lt finance"], ["ABCAPITAL", "Aditya Birla Capital", ""], ["POLICYBZR", "PB Fintech", "policybazaar|policy bazaar"],
  ["PAYTM", "Paytm", "one97"], ["NYKAA", "Nykaa", ""], ["DMART", "Avenue Supermarts", "d mart"],
  ["INDIGO", "InterGlobe Aviation", "interglobe"], ["HAVELLS", "Havells", ""], ["VOLTAS", "Voltas", ""],
  ["DIXON", "Dixon Technologies", ""], ["POLYCAB", "Polycab", ""], ["SIEMENS", "Siemens", ""], ["ABB", "ABB India", ""],
  ["CUMMINSIND", "Cummins India", "cummins"], ["BHARATFORG", "Bharat Forge", ""], ["TVSMOTOR", "TVS Motor", "tvs"],
  ["ASHOKLEY", "Ashok Leyland", ""], ["TIINDIA", "Tube Investments", ""], ["MOTHERSON", "Samvardhana Motherson", ""],
  ["BOSCHLTD", "Bosch", ""], ["MRF", "MRF", ""], ["BALKRISIND", "Balkrishna Industries", "bkt"],
  ["APOLLOTYRE", "Apollo Tyres", ""], ["EXIDEIND", "Exide Industries", "exide"], ["ESCORTS", "Escorts Kubota", ""],
  ["DLF", "DLF", ""], ["GODREJPROP", "Godrej Properties", ""], ["OBEROIRLTY", "Oberoi Realty", "oberoi"],
  ["LODHA", "Lodha Developers", "lodha|macrotech"], ["PRESTIGE", "Prestige Estates", ""], ["PHOENIXLTD", "Phoenix Mills", ""],
  ["AMBUJACEM", "Ambuja Cements", "ambuja"], ["ACC", "ACC", ""], ["SHREECEM", "Shree Cement", ""],
  ["DALBHARAT", "Dalmia Bharat", "dalmia"], ["JKCEMENT", "JK Cement", ""], ["PIDILITIND", "Pidilite", ""],
  ["BERGEPAINT", "Berger Paints", ""], ["DABUR", "Dabur", ""], ["MARICO", "Marico", ""],
  ["GODREJCP", "Godrej Consumer", ""], ["COLPAL", "Colgate-Palmolive", "colgate"], ["UNITDSPR", "United Spirits", ""],
  ["JUBLFOOD", "Jubilant FoodWorks", "jubilant food|dominos"], ["PAGEIND", "Page Industries", ""],
  ["VBL", "Varun Beverages", ""], ["LUPIN", "Lupin", ""], ["AUROPHARMA", "Aurobindo Pharma", "aurobindo"],
  ["ALKEM", "Alkem", ""], ["BIOCON", "Biocon", ""], ["GLENMARK", "Glenmark", ""], ["ZYDUSLIFE", "Zydus Lifesciences", "zydus"],
  ["MANKIND", "Mankind Pharma", ""], ["LAURUSLABS", "Laurus Labs", ""], ["MAXHEALTH", "Max Healthcare", ""],
  ["FORTIS", "Fortis Healthcare", "fortis"], ["LALPATHLAB", "Dr Lal PathLabs", "lal pathlabs|lal path labs"],
  ["PERSISTENT", "Persistent Systems", ""], ["COFORGE", "Coforge", ""], ["MPHASIS", "Mphasis", ""],
  ["OFSS", "Oracle Financial Services", ""], ["KPITTECH", "KPIT Technologies", "kpit"], ["NAUKRI", "Info Edge", ""],
  ["CDSL", "CDSL", ""], ["BSE", "BSE Ltd", "bse limited|bse share|bse stock"], ["MCX", "MCX", "multi commodity exchange"],
  ["ANGELONE", "Angel One", ""], ["CAMS", "CAMS", "computer age management services|cams share|cams stock"], ["IEX", "Indian Energy Exchange", ""], ["PIIND", "PI Industries", ""],
  ["UPL", "UPL", ""], ["SRF", "SRF", ""], ["DEEPAKNTR", "Deepak Nitrite", ""], ["NAVINFLUOR", "Navin Fluorine", ""],
  ["COROMANDEL", "Coromandel International", "coromandel"], ["CHAMBLFERT", "Chambal Fertilisers", ""],
  ["CONCOR", "Container Corporation", ""], ["DELHIVERY", "Delhivery", ""], ["GMRAIRPORT", "GMR Airports", "gmr"],
  ["JSWENERGY", "JSW Energy", ""], ["SUZLON", "Suzlon", ""], ["CGPOWER", "CG Power", ""], ["KEI", "KEI Industries", ""],
  ["APLAPOLLO", "APL Apollo", ""], ["ASTRAL", "Astral", ""], ["SUPREMEIND", "Supreme Industries", ""],
  ["KALYANKJIL", "Kalyan Jewellers", ""], ["MAZDOCK", "Mazagon Dock", "mazagon"], ["BDL", "Bharat Dynamics", ""],
  ["SOLARINDS", "Solar Industries", ""], ["HUDCO", "HUDCO", ""], ["NBCC", "NBCC", ""], ["PATANJALI", "Patanjali Foods", "patanjali"],
  // Added after checking NSE's official list (fo_mktlots.csv, Dec 2026).
  ["360ONE", "360 ONE WAM", "360 one|360one wam|iifl wealth"], ["AMBER", "Amber Enterprises", ""], ["ANANDRATHI", "Anand Rathi Wealth", "anand rathi"],
  ["ACUTAAS", "Acutaas Chemicals", "ami organics"], ["BLUESTARCO", "Blue Star", "bluestar"], ["APARINDS", "Apar Industries", "apar"],
  ["CROMPTON", "Crompton Greaves Consumer", "crompton|crompton greaves"], ["COCHINSHIP", "Cochin Shipyard", "cochin ship"],
  ["CUB", "City Union Bank", "city union"], ["GVT&D", "GE Vernova T&D India", "ge vernova|ge t&d|ge vernova t&d"],
  ["HYUNDAI", "Hyundai Motor India", "hyundai|hyundai india"], ["KAYNES", "Kaynes Technology", "kaynes"], ["ATHERENERG", "Ather Energy", "ather"],
  ["PGEL", "PG Electroplast", ""], ["PNBHOUSING", "PNB Housing Finance", "pnb housing"], ["PREMIERENE", "Premier Energies", ""],
  ["SONACOMS", "Sona BLW Precision", "sona comstar|sona blw"], ["SWIGGY", "Swiggy", "instamart"], ["UNOMINDA", "Uno Minda", ""],
  ["ICICILIFE", "ICICI Prudential Life", "icici pru life|icici prudential life|icici life|icicipruli"], ["VMM", "Vishal Mega Mart", ""],
  ["WAAREEENER", "Waaree Energies", "waaree"], ["GODFRYPHLP", "Godfrey Phillips", "godfrey"], ["RADICO", "Radico Khaitan", ""],
  ["INDHOTEL", "Indian Hotels", "ihcl|taj hotels"], ["MAHABANK", "Bank of Maharashtra", "maha bank"], ["ENRIN", "Siemens Energy India", "siemens energy"],
  ["MOTILALOFS", "Motilal Oswal", "motilal"], ["NAM-INDIA", "Nippon Life India AMC", "nippon life|nippon amc|nippon india amc"],
  ["KARURVYSYA", "Karur Vysya Bank", "karur vysya|kvb"], ["KFINTECH", "KFin Technologies", "kfin"], ["LTM", "LTIMindtree", "lti mindtree|ltim"],
  ["SAGILITY", "Sagility", "sagility india"], ["UJJIVANSFB", "Ujjivan Small Finance Bank", "ujjivan"], ["POWERINDIA", "Hitachi Energy India", "hitachi energy"],
  ["SYRMA", "Syrma SGS", "syrma sgs"], ["FORCEMOT", "Force Motors", ""], ["DATAPATTNS", "Data Patterns", ""], ["MFSL", "Max Financial Services", "max financial|max life|axis max life"],
];

// Well-known stocks that left NSE F&O. Users can still ask about them, but F&O scans and lists skip them.
export const NOT_IN_FNO = new Set(["TATACOMM", "TATACHEM", "IGL", "MGL", "IRCTC", "TORNTPOWER", "M&MFIN", "MRF", "BALKRISIND", "APOLLOTYRE",
  "EXIDEIND", "ESCORTS", "ACC", "DALBHARAT", "JKCEMENT", "BERGEPAINT", "LALPATHLAB", "IEX", "DEEPAKNTR", "CHAMBLFERT", "HUDCO"]);

// Tickers that are everyday words: only their longer aliases ("oil india", "vodafone idea") are used.
const NOT_ALIASES = new Set(["oil", "idea", "sail", "eternal", "mankind", "escorts", "prestige", "persistent", "bse", "cams", "kalyan", "amber", "cub", "ltm"]);

const cleanName = name => name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/'/g, "").replace(/\s+/g, " ").trim();
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const FNO_STOCKS = RAW.map(([symbol, name, extra]) => {
  const aliases = new Set([cleanName(name), ...extra.split("|").filter(Boolean)]);
  const ticker = symbol.toLowerCase();
  if (!NOT_ALIASES.has(ticker)) aliases.add(ticker);
  for (const word of NOT_ALIASES) aliases.delete(word);
  const list = [...aliases];
  if (!list.length) throw new Error(`${symbol} has no usable aliases`); // an empty list would match every headline
  // Headline matching: names/aliases of 3+ characters as whole words ("bse share" also matches "BSE shares").
  const words = list.filter(alias => alias.length >= 3).map(alias => `\\b${escape(alias)}s?\\b`);
  // Tickers that are also ordinary words ("BSE" the exchange, "SAIL" the verb) count only when the headline
  // uses them as a company: "BSE raises options fees", "BSE shares jump", "SAIL's Q3 profit".
  if (NOT_ALIASES.has(ticker) && ticker !== "oil") words.push(`\\b${ticker}(?:'s)?\\s+(?:shares?|stock|scrip|ltd|limited|raises?|hikes?|cuts?|revises?|announces?|reports?|posts?|q[1-4]|board|bags?|wins?|signs?|launches?|acquires?|plans?|declares?|approves?)\\b`);
  // "Bank of India" is also the end of "Union/State/Central Bank of India".
  if (symbol === "BANKINDIA") words.splice(0, words.length, "(?<!\\b(?:union|state|central) )\\bbank of india\\b", "\\bbankindia\\b");
  const pattern = words.length ? new RegExp(words.join("|"), "i") : /(?!)/;
  return { symbol, name, aliases: list, pattern, fno: !NOT_IN_FNO.has(symbol) };
});
