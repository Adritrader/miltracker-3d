/**
 * Client-side military filtering and categorization logic
 */
import { icaoCountry } from './icaoCountry.js';

// ── Country data: ISO-2 code → { name, emoji } ────────────────────────────
const COUNTRY_DATA = {
  US: { name: 'United States',   emoji: '🇺🇸' },
  GB: { name: 'United Kingdom',  emoji: '🇬🇧' },
  UK: { name: 'United Kingdom',  emoji: '🇬🇧' }, // alias
  FR: { name: 'France',          emoji: '🇫🇷' },
  DE: { name: 'Germany',         emoji: '🇩🇪' },
  RU: { name: 'Russia',          emoji: '🇷🇺' },
  CN: { name: 'China',           emoji: '🇨🇳' },
  IL: { name: 'Israel',          emoji: '🇮🇱' },
  TR: { name: 'Turkey',          emoji: '🇹🇷' },
  IR: { name: 'Iran',            emoji: '🇮🇷' },
  UA: { name: 'Ukraine',         emoji: '🇺🇦' },
  IN: { name: 'India',           emoji: '🇮🇳' },
  PK: { name: 'Pakistan',        emoji: '🇵🇰' },
  SA: { name: 'Saudi Arabia',    emoji: '🇸🇦' },
  AU: { name: 'Australia',       emoji: '🇦🇺' },
  JP: { name: 'Japan',           emoji: '🇯🇵' },
  KR: { name: 'South Korea',     emoji: '🇰🇷' },
  KP: { name: 'North Korea',     emoji: '🇰🇵' },
  BR: { name: 'Brazil',          emoji: '🇧🇷' },
  CA: { name: 'Canada',          emoji: '🇨🇦' },
  PL: { name: 'Poland',          emoji: '🇵🇱' },
  IT: { name: 'Italy',           emoji: '🇮🇹' },
  ES: { name: 'Spain',           emoji: '🇪🇸' },
  NL: { name: 'Netherlands',     emoji: '🇳🇱' },
  NO: { name: 'Norway',          emoji: '🇳🇴' },
  SE: { name: 'Sweden',          emoji: '🇸🇪' },
  BE: { name: 'Belgium',         emoji: '🇧🇪' },
  GR: { name: 'Greece',          emoji: '🇬🇷' },
  RO: { name: 'Romania',         emoji: '🇷🇴' },
  FI: { name: 'Finland',         emoji: '🇫🇮' },
  DK: { name: 'Denmark',         emoji: '🇩🇰' },
  PT: { name: 'Portugal',        emoji: '🇵🇹' },
  CY: { name: 'Cyprus',          emoji: '🇨🇾' },
  KW: { name: 'Kuwait',          emoji: '🇰🇼' },
  AE: { name: 'UAE',             emoji: '🇦🇪' },
  QA: { name: 'Qatar',           emoji: '🇶🇦' },
  BH: { name: 'Bahrain',         emoji: '🇧🇭' },
  JO: { name: 'Jordan',          emoji: '🇯🇴' },
  EG: { name: 'Egypt',           emoji: '🇪🇬' },
  LB: { name: 'Lebanon',         emoji: '🇱🇧' },
  SY: { name: 'Syria',           emoji: '🇸🇾' },
  IQ: { name: 'Iraq',            emoji: '🇮🇶' },
  YE: { name: 'Yemen',           emoji: '🇾🇪' },
  TW: { name: 'Taiwan',          emoji: '🇹🇼' },
  SG: { name: 'Singapore',       emoji: '🇸🇬' },
  MY: { name: 'Malaysia',        emoji: '🇲🇾' },
  TH: { name: 'Thailand',        emoji: '🇹🇭' },
  ID: { name: 'Indonesia',       emoji: '🇮🇩' },
  PH: { name: 'Philippines',     emoji: '🇵🇭' },
  VN: { name: 'Vietnam',         emoji: '🇻🇳' },
  NATO: { name: 'NATO',          emoji: '🔵' },
};

// Operator strings (ownOp field from ADS-B) → ISO-2 code
const OPERATOR_TO_CODE = {
  // USA
  'USAF':            'US', 'US AIR FORCE':    'US', 'UNITED STATES AIR FORCE': 'US',
  'USN':             'US', 'US NAVY':         'US', 'UNITED STATES NAVY':      'US',
  'USMC':            'US', 'US MARINE CORPS': 'US', 'USARMY':                  'US',
  'US ARMY':         'US', 'USCG':            'US', 'US COAST GUARD':          'US',
  'AFSOC':           'US', 'ACC':             'US', 'AMC':                     'US',
  'UNITED STATES':   'US',
  // UK
  'RAF':   'GB', 'ROYAL AIR FORCE': 'GB', 'RN': 'GB',
  'ROYAL NAVY': 'GB', 'AAC': 'GB', 'ARMY AIR CORPS': 'GB',
  'UNITED KINGDOM': 'GB',
  // France
  'FAF':  'FR', 'FRENCH AIR FORCE': 'FR', 'ARMEE DE L AIR': 'FR',
  'MARINE NATIONALE': 'FR', 'FRENCH NAVY': 'FR',
  // Germany
  'LUFTWAFFE': 'DE', 'GERMAN AIR FORCE': 'DE', 'BUNDESWEHR': 'DE',
  // Russia
  'VKS': 'RU', 'RUSSIAN AIR FORCE': 'RU', 'VMF': 'RU',
  'RUSSIAN NAVY': 'RU', 'RUSSIAN AEROSPACE': 'RU',
  // China
  'PLAAF': 'CN', 'PLAN': 'CN', 'PLA AIR FORCE': 'CN', 'PLA NAVY': 'CN',
  // Israel
  'IAF': 'IL', 'ISRAEL AIR FORCE': 'IL', 'IDF': 'IL',
  // Turkey
  'THK': 'TR', 'TURKISH AIR FORCE': 'TR',
  // Iran
  'IRIAF': 'IR', 'IRANIAN AIR FORCE': 'IR', 'IRGC': 'IR', 'IRIAF/IRGC': 'IR',
  // Saudi Arabia
  'RSAF': 'SA', 'ROYAL SAUDI AIR FORCE': 'SA',
  // Australia
  'RAAF': 'AU', 'ROYAL AUSTRALIAN AIR FORCE': 'AU',
  // Canada
  'RCAF': 'CA', 'ROYAL CANADIAN AIR FORCE': 'CA',
  // India
  'IAF IN': 'IN', 'INDIAN AIR FORCE': 'IN',
  // Japan
  'JASDF': 'JP', 'JMSDF': 'JP', 'JAPAN AIR SELF-DEFENSE FORCE': 'JP',
  // South Korea
  'ROKAF': 'KR', 'SOUTH KOREAN AIR FORCE': 'KR',
  // Italy
  'AMI': 'IT', 'ITALIAN AIR FORCE': 'IT',
  // Spain
  'EJERCITO DEL AIRE': 'ES', 'SPANISH AIR FORCE': 'ES',
  // Netherlands
  'RNLAF': 'NL', 'ROYAL NETHERLANDS AIR FORCE': 'NL',
  // Norway
  'RNoAF': 'NO', 'ROYAL NORWEGIAN AIR FORCE': 'NO',
  // Poland
  'POLISH AIR FORCE': 'PL',
  // NATO
  'NATO': 'NATO', 'NATO AWACS': 'NATO',
};

// Full country names → ISO-2 (for `origin_country` strings)
const NAME_TO_CODE = {};
for (const [code, { name }] of Object.entries(COUNTRY_DATA)) {
  NAME_TO_CODE[name.toUpperCase()] = code;
}
// Common aliases
NAME_TO_CODE['USA'] = 'US';
NAME_TO_CODE['RUSSIA'] = 'RU';
NAME_TO_CODE['RUSSIAN FEDERATION'] = 'RU';
NAME_TO_CODE['CHINA'] = 'CN';
NAME_TO_CODE["PEOPLE'S REPUBLIC OF CHINA"] = 'CN';
NAME_TO_CODE['IRAN'] = 'IR';
NAME_TO_CODE['ISLAMIC REPUBLIC OF IRAN'] = 'IR';
NAME_TO_CODE['UK'] = 'GB';
NAME_TO_CODE['UNITED KINGDOM'] = 'GB';
NAME_TO_CODE['GREAT BRITAIN'] = 'GB';
NAME_TO_CODE['SOUTH KOREA'] = 'KR';
NAME_TO_CODE['REPUBLIC OF KOREA'] = 'KR';
NAME_TO_CODE['NORTH KOREA'] = 'KP';
NAME_TO_CODE["DEMOCRATIC PEOPLE'S REPUBLIC OF KOREA"] = 'KP';
NAME_TO_CODE['SAUDI ARABIA'] = 'SA';
NAME_TO_CODE['NETHERLANDS'] = 'NL';
NAME_TO_CODE['GERMANY'] = 'DE';
NAME_TO_CODE['FRANCE'] = 'FR';
NAME_TO_CODE['ITALY'] = 'IT';
NAME_TO_CODE['SPAIN'] = 'ES';
NAME_TO_CODE['TURKEY'] = 'TR';
NAME_TO_CODE['AUSTRALIA'] = 'AU';
NAME_TO_CODE['CANADA'] = 'CA';
NAME_TO_CODE['NORWAY'] = 'NO';
NAME_TO_CODE['POLAND'] = 'PL';
NAME_TO_CODE['ISRAEL'] = 'IL';
NAME_TO_CODE['UKRAINE'] = 'UA';
NAME_TO_CODE['INDIA'] = 'IN';
NAME_TO_CODE['JAPAN'] = 'JP';

/**
 * Resolve any country/operator string to { code, name, emoji }.
 * Returns unknown placeholder if nothing matches.
 */
const REGION_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const COUNTRY_NAME_FIX = { 'Hong Kong SAR China': 'Hong Kong', 'Bosnia & Herzegovina': 'Bosnia and Herzegovina' };
const flagEmoji = (code) => String.fromCodePoint(...[...code].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));

export function resolveCountry(input = '') {
  if (!input) return { code: '??', name: 'Unknown', emoji: '🏳' };
  const upper = input.trim().toUpperCase();

  // 1. Direct ISO-2 code (e.g. flag field on ships)
  if (COUNTRY_DATA[upper]) {
    const d = COUNTRY_DATA[upper];
    return { code: upper, name: d.name, emoji: d.emoji };
  }
  // 1b. Any other ISO-2 code (the ICAO address table covers ~160 states)
  if (/^[A-Z]{2}$/.test(upper) && REGION_NAMES) {
    const name = REGION_NAMES.of(upper);
    if (name && name !== upper) return { code: upper, name: COUNTRY_NAME_FIX[name] || name, emoji: flagEmoji(upper) };
  }
  // 2. Operator name
  if (OPERATOR_TO_CODE[upper]) {
    const code = OPERATOR_TO_CODE[upper];
    const d = COUNTRY_DATA[code];
    return { code, name: d?.name || code, emoji: d?.emoji || '🏳' };
  }
  // 3. Full country name
  if (NAME_TO_CODE[upper]) {
    const code = NAME_TO_CODE[upper];
    const d = COUNTRY_DATA[code];
    return { code, name: d?.name || input, emoji: d?.emoji || '🏳' };
  }
  // 4. Partial match in operator table
  for (const [key, code] of Object.entries(OPERATOR_TO_CODE)) {
    if (upper.includes(key) || key.includes(upper)) {
      const d = COUNTRY_DATA[code];
      return { code, name: d?.name || code, emoji: d?.emoji || '🏳' };
    }
  }
  // 5. Return as-is with white flag
  return { code: '??', name: input, emoji: '🏳' };
}

// Legacy exports kept for backward compatibility
export const COUNTRY_FLAGS = Object.fromEntries(
  Object.entries(COUNTRY_DATA).map(([, { name, emoji }]) => [name, emoji])
);

/**
 * Derive country name from ICAO24 hex prefix (military allocations).
 * Used as fallback when ownOp/origin_country is not set.
 * Returns ISO-2 code.
 */
export function icaoToCountry(hex = '') {
  // Real ICAO 24-bit address blocks by state (utils/icaoCountry.js). The old
  // prefix list mixed up countries (718 → SA instead of KR, 4A0 → SE instead
  // of RO, Israel/Korea) and missed whole air forces (Luftwaffe 3E/3F, Belgium 44F),
  // which also broke the country and alliance filters.
  return icaoCountry(hex);
}

// ─── Military Airport / Base names ───────────────────────────────────────────
// Maps ICAO airport codes to human-readable base names.
// Covers major military airfields worldwide.
const MIL_AIRPORTS = {
  // US — CONUS
  KADW: 'Joint Base Andrews, MD', KLFI: 'Langley AFB, VA', KNGU: 'Norfolk NAS, VA',
  KOFF: 'Offutt AFB, NE', KHIF: 'Hill AFB, UT', KEDW: 'Edwards AFB, CA',
  KNKX: 'Miramar MCAS, CA', KNZY: 'North Island NAS, CA', KNTD: 'Point Mugu NAS, CA',
  KLSV: 'Nellis AFB, NV', KNFL: 'Fallon NAS, NV', KBLV: 'Scott AFB, IL',
  KDOV: 'Dover AFB, DE', KWRI: 'McGuire AFB, NJ', KNHK: 'Patuxent River NAS, MD',
  KTIK: 'Tinker AFB, OK', KBAD: 'Barksdale AFB, LA', KSKF: 'Lackland AFB, TX',
  KRND: 'Randolph AFB, TX', KDYS: 'Dyess AFB, TX', KFSI: 'Fort Sill, OK',
  KGTB: 'Fort Drum, NY', KFAF: 'Fort Eustis, VA', KNIP: 'Jacksonville NAS, FL',
  KPAM: 'Tyndall AFB, FL', KGUS: 'Grissom ARB, IN', KFOE: 'Topeka Forbes, KS',
  KSZL: 'Whiteman AFB, MO', KFBG: 'Fort Bragg, NC', KPOB: 'Pope Field, NC',
  KCHS: 'Charleston AFB, SC', KSUU: 'Travis AFB, CA', KSKA: 'Fairchild AFB, WA',
  KNUW: 'Whidbey Island NAS, WA', KGFK: 'Grand Forks AFB, ND', KMOT: 'Minot AFB, ND',
  KRDR: 'Grand Forks AFB, ND', KEND: 'Vance AFB, OK', KSPS: 'Sheppard AFB, TX',
  KHMN: 'Holloman AFB, NM', KRCA: 'Ellsworth AFB, SD',
  KNTU: 'Oceana NAS, VA', KPNS: 'Pensacola NAS, FL', KJAX: 'Jacksonville NAS, FL',
  // US — Pacific
  PHNL: 'Hickam AFB, HI', PHIK: 'Hickam AFB, HI', PGUA: 'Andersen AFB, Guam',
  RJTY: 'Yokota AB, Japan', RJTT: 'Yokota AB, Japan', RJFK: 'Kanoya AB, Japan',
  RJSA: 'Misawa AB, Japan', RJOI: 'Iwakuni MCAS, Japan', RJNN: 'Nagoya AB, Japan',
  RODN: 'Kadena AB, Okinawa', ROTM: 'Futenma MCAS, Okinawa',
  RKSO: 'Osan AB, South Korea', RKSS: 'Gimpo AB, South Korea', RKJK: 'Kunsan AB, South Korea',
  // US — Europe / Middle East
  ETAR: 'Ramstein AB, Germany', ETAD: 'Spangdahlem AB, Germany',
  LICZ: 'Sigonella NAS, Italy', LIPA: 'Aviano AB, Italy', LICG: 'Pantelleria, Italy',
  LTAG: 'Incirlik AB, Turkey', OKBK: 'Al Udeid AB, Qatar', OKAS: 'Ali Al Salem, Kuwait',
  OMAM: 'Al Dhafra AB, UAE', OMSJ: 'Sharjah, UAE', ORBI: 'Baghdad Intl, Iraq',
  OBBI: 'Bahrain Intl / NSA Bahrain', OTBH: 'Al Udeid AB, Qatar',
  LCRA: 'RAF Akrotiri, Cyprus', LMML: 'Malta / NATO Hub',
  // UK
  EGVN: 'RAF Brize Norton', EGXW: 'RAF Waddington', EGXC: 'RAF Coningsby',
  EGQL: 'RAF Leuchars', EGYM: 'RAF Marham', EGDY: 'RNAS Yeovilton',
  EGDR: 'RNAS Culdrose', EGYP: 'RAF Mount Pleasant, Falklands',
  // France
  LFOA: 'BA 123 Orléans-Bricy', LFBC: 'BA 120 Cazaux', LFSI: 'BA 133 Nancy-Ochey',
  LFOE: 'BA 105 Évreux', LFBM: 'BA 118 Mont-de-Marsan',
  // Germany
  ETNG: 'Geilenkirchen NATO AWACS', ETNN: 'Nörvenich AB', ETSN: 'Neuburg AB',
  // Russia
  UUBW: 'Zhukovsky / Ramenskoye', XUBS: 'Engels-2 (Bomber Base)',
  URWW: 'Volgograd / Southern MD', URSS: 'Sochi-Adler (mil)',
  // Middle East
  LLBG: 'Ben Gurion / Nevatim adj', LLNV: 'Nevatim AB, Israel',
  LLHA: 'Haifa / Ramat David, Israel', OIII: 'Tehran Mehrabad, Iran',
  OIFM: 'Isfahan / Shahid Babaei, Iran', OIIE: 'Imam Khomeini, Iran',
  // NATO Baltic / Eastern Europe
  EYSA: 'Šiauliai AB, Lithuania', EETN: 'Ämari AB, Estonia',
  EPKS: 'Krzesiny AB, Poland', LZSL: 'Sliač AB, Slovakia',
  // Other
  ZSJN: 'Jinan Yaoqiang (PLAAF)', ZSAM: 'Xiamen (PLAAF exercises)',
  RCSS: 'Songshan AB, Taiwan', RCMQ: 'Ching Chuan Kang AB, Taiwan',
  RKJJ: 'Gwangju AB, South Korea', VIDP: 'Delhi / Palam AFB, India',
};

/** Resolve airport ICAO/IATA code to a human-readable military base name */
export function resolveAirport(code) {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  return MIL_AIRPORTS[upper] || upper;
}

/**
 * Human-readable names for ICAO aircraft type designators.
 * Covers the most common military types visible in ADS-B feeds.
 */
export const AIRCRAFT_TYPE_NAMES = {
  // US transports / tankers
  C17:  'C-17 Globemaster III',
  C5M:  'C-5M Super Galaxy',
  C5:   'C-5 Galaxy',
  C130: 'C-130 Hercules',
  C130J:'C-130J Super Hercules',
  KC135:'KC-135 Stratotanker',
  KC46: 'KC-46 Pegasus',
  C12:  'C-12 Huron',
  C21:  'C-21A Learjet',
  C32:  'C-32A (757 VIP)',
  C37:  'C-37 Gulfstream',
  C40:  'C-40 Clipper (737)',
  VC25: 'VC-25 Air Force One',
  // US bombers
  B52:  'B-52 Stratofortress',
  B1:   'B-1 Lancer',
  B2:   'B-2 Spirit',
  // US fighters/attack
  F15:  'F-15 Eagle',
  F16:  'F-16 Fighting Falcon',
  F18:  'F/A-18 Hornet',
  F35:  'F-35 Lightning II',
  A10:  'A-10 Thunderbolt II',
  F22:  'F-22 Raptor',
  // US ISR / special
  RC135:'RC-135 Rivet Joint',
  E3:   'E-3 Sentry (AWACS)',
  E8:   'E-8 JSTARS',
  U2:   'U-2 Dragon Lady',
  RQ4:  'RQ-4 Global Hawk',
  MQ9:  'MQ-9 Reaper',
  P8:   'P-8 Poseidon',
  EP3:  'EP-3 Aries',
  // US rotary
  V22:  'V-22 Osprey',
  UH60: 'UH-60 Black Hawk',
  CH47: 'CH-47 Chinook',
  AH64: 'AH-64 Apache',
  // European
  A400:'A400M Atlas',
  MRTT:'A330 MRTT Tanker',
  E145:'Embraer 145 (AEW)',
  F2:  'Rafale',
  EF:  'Eurofighter Typhoon',
  TPHR:'Typhoon',
  PA18:'PA-18 (Observation)',
  DO28:'Do-228 Maritime Patrol',
  // Russian
  IL76:'Il-76 Candid',
  IL78:'Il-78 Midas (tanker)',
  IL20:'Il-20 Coot-A (ISR)',
  TU95:'Tu-95 Bear',
  TU22:'Tu-22M Backfire',
  TU160:'Tu-160 Blackjack',
  SU27:'Su-27 Flanker',
  SU57:'Su-57 Felon',
  MIG31:'MiG-31 Foxhound',
  // Generic
  GLF5:'Gulfstream V',
  GLF6:'Gulfstream VI',
  F900:'Falcon 900',
  CL60:'Challenger 600',
  // Frequent in the military feed (added 2026-12)
  EUFI: 'Eurofighter Typhoon',
  DHC6: 'DHC-6 Twin Otter',
  TEX2: 'T-6 Texan II',
  T38: 'T-38 Talon',
  HAWK: 'BAE Hawk',
  PC21: 'Pilatus PC-21',
  PC7: 'Pilatus PC-7',
  G12T: 'Grob G 120TP',
  G115: 'Grob G 115',
  T34T: 'T-34C Turbo Mentor',
  TUCA: 'EMB-312 Tucano',
  L39: 'Aero L-39 Albatros',
  F5: 'F-5 Tiger II',
  DA40: 'Diamond DA40',
  C172: 'Cessna 172',
  EC45: 'H145 / UH-72 Lakota',
  EC35: 'H135',
  H60: 'UH-60 Black Hawk / SH-60 Seahawk',
  H47: 'CH-47 Chinook',
  H64: 'AH-64 Apache',
  A109: 'AW109',
  A119: 'AW119 Koala',
  A139: 'AW139',
  A169: 'AW169',
  EH10: 'AW101 Merlin',
  B212: 'Bell 212 / UH-1N',
  B429: 'Bell 429',
  EN48: 'Enstrom 480',
  MI8: 'Mi-8 / Mi-17',
  K35R: 'KC-135R Stratotanker',
  C30J: 'C-130J Super Hercules',
  C27J: 'C-27J Spartan',
  C295: 'Airbus C295',
  CN35: 'CN235',
  A332: 'A330-200 / A330 MRTT',
  A310: 'A310 / A310 MRTT',
  E3TF: 'E-3 Sentry (AWACS)',
  M28: 'PZL M28 Skytruck',
  L410: 'L-410 Turbolet',
  D228: 'Dornier 228',
  D328: 'Dornier 328',
  SF34: 'Saab 340',
  AT72: 'ATR 72',
  AT76: 'ATR 72-600',
  PC6T: 'Pilatus PC-6 Porter',
  PC12: 'Pilatus PC-12',
  SW4: 'Metro / C-26',
  BE20: 'King Air 200 / C-12 Huron',
  B350: 'King Air 350 / MC-12',
  BE9L: 'King Air 90',
  TBM7: 'TBM 700',
  E121: 'EMB 121 Xingu',
  P180: 'Piaggio P.180 Avanti',
  C560: 'Citation V / UC-35',
  C680: 'Citation Sovereign',
  E550: 'Embraer Praetor 500',
  E135: 'Embraer Legacy 600 / ERJ-135',
  E35L: 'Embraer Legacy 600/650',
  E170: 'Embraer E170',
  F2TH: 'Falcon 2000',
  FA50: 'Falcon 50',
  GLEX: 'Global Express',
  GL5T: 'Global 5000',
  GL7T: 'Global 7500',
  GA5C: 'Gulfstream G500',
  GA6C: 'Gulfstream G600',
  B736: 'Boeing 737-600',
  B738: 'Boeing 737-800',
  B764: 'Boeing 767-400',
  A320: 'Airbus A320',
  T204: 'Tu-204 / Tu-214',
  TWR: 'Ground transmitter (not an aircraft)',
  DRON: 'Drone (unspecified)',
};

/** Return human-readable aircraft type or the raw code if not found. */
export function getAircraftTypeName(code = '') {
  if (!code) return '';
  const upper = code.trim().toUpperCase();
  return AIRCRAFT_TYPE_NAMES[upper] || code.trim();
}

// Set of ICAO type designators that are rotary-wing (helicopters / tiltrotors)
const HELICOPTER_TYPES = new Set([
  'AH64','AH6','AH1','UH60','H60','UH1','H1',
  'CH47','CH53','CH46','MH60','MH47','MH6',
  'V22','MV22','CV22',
  'NH90','EC35','EC45','EC25','EC30','H135','H145','H155','H160','H175','H215','H225',
  'AS332','AS365','AS532','SA330','SA341','SA342',
  'S70','S92','S76','S61','SEA','LYNX','MRLN','EH101',
  'MI8','MI17','MI24','MI28','MI35','KA27','KA28','KA31','KA52',
  'OH58','TH67','ROB44','ROB66','BELL','BO105','BK117','MD500','MD902',
]);

/** Returns true if the ICAO type designator is a helicopter or tiltrotor. */
export function isHelicopter(typeCode = '') {
  if (!typeCode) return false;
  const upper = typeCode.trim().toUpperCase();
  if (HELICOPTER_TYPES.has(upper)) return true;
  // Prefix heuristics: many civilian helo codes start with H followed by digits
  if (/^H[0-9]/.test(upper)) return true;
  // ICAO designators: Leonardo AW1x9 (A109…A189), AW101 (EH10), Bell 2xx/4xx/505,
  // Enstrom, Robinson, Airbus/Eurocopter AS3x/EC1x, Sikorsky S-xx
  if (/^(A1[0-8]9|EH10|B(06|06T|105|204|205|206|212|222|230|407|412|427|429|430|449|505)|EN(28|48)|R(22|44|66)|AS(32|35|50|55|65)|EC(20|30|55|75)|S(55|58|61|64|70|76|92)|LYNX|NH90|PUMA|ALO3|ALH|DHRU|LCH|Z(8|9|10|19|20))$/.test(upper)) return true;
  return false;
}

export const ALLIANCE_GROUPS = {
  // All 32 members (2024). The NATO E-3A fleet flies on Luxembourg registrations.
  NATO: ['NATO', 'Albania', 'Belgium', 'Bulgaria', 'Canada', 'Croatia', 'Czechia', 'Czech Republic',
    'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Italy',
    'Latvia', 'Lithuania', 'Luxembourg', 'Montenegro', 'Netherlands', 'North Macedonia', 'Norway',
    'Poland', 'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Turkey', 'Türkiye',
    'United Kingdom', 'United States'],
  'Axis of Concern': ['Russia', 'China', 'Iran', 'North Korea'],
  Other: ['Israel', 'Ukraine', 'India', 'Pakistan', 'Saudi Arabia',
    'Australia', 'Japan', 'South Korea', 'Brazil'],
};

export function getAlliance(country) {
  for (const [group, countries] of Object.entries(ALLIANCE_GROUPS)) {
    if (countries.includes(country)) return group;
  }
  // Any other identified country is "Other" (the Others filter); unknown stays Unknown
  return country && country !== 'Unknown' ? 'Other' : 'Unknown';
}

// ── Active-conflict operational zones ─────────────────────────────────────
// Any aircraft or ship outside these bounding boxes is likely on a routine
// home-nation sortie and should be hidden to avoid cluttering the map.
// The filter is bypassed when the user selects a specific country/alliance.
// NOTE (I2): These are rectangular bounding boxes used ONLY to decide which aircraft
// are shown on the map when no country/alliance filter is active.
// For circular threat zones used in danger detection, see
// backend/services/aiDanger.js CONFLICT_ZONES.
const OPERATIONAL_ZONES = [
  // Middle East: Israel/Gaza/Lebanon/Syria/Iraq/Iran/Yemen/Gulf
  { name: 'middle-east',    minLat:  8, maxLat: 43, minLon: 24, maxLon: 66 },
  // Ukraine + Russia frontline + Black Sea
  { name: 'ukraine',        minLat: 43, maxLat: 58, minLon: 22, maxLon: 45 },
  // Caucasus
  { name: 'caucasus',       minLat: 37, maxLat: 45, minLon: 38, maxLon: 53 },
  // Horn of Africa / East Africa / Red Sea
  { name: 'horn-africa',    minLat: -5, maxLat: 16, minLon: 38, maxLon: 56 },
  // North Africa / Libya / Sahel
  { name: 'sahel',          minLat:  5, maxLat: 35, minLon:-18, maxLon: 42 },
  // South Asia / Pakistan / Afghanistan / Kashmir
  { name: 'south-asia',     minLat: 22, maxLat: 38, minLon: 60, maxLon: 82 },
  // East Asia: Taiwan Strait / South China Sea / Korea Peninsula / Japan
  { name: 'east-asia',      minLat:  5, maxLat: 46, minLon:107, maxLon:145 },
  // Myanmar / Southeast Asia
  { name: 'southeast-asia', minLat:  8, maxLat: 28, minLon: 92, maxLon:102 },
  // Mediterranean + Atlantic approaches (Rota ES at -6.3°, Gibraltar at -5.3°)
  { name: 'mediterranean',  minLat: 30, maxLat: 48, minLon:-12, maxLon: 36 },
  // Baltic / Eastern Europe (NATO reinforcement)
  { name: 'baltic',         minLat: 53, maxLat: 60, minLon: 14, maxLon: 30 },
  // North Atlantic / Norwegian Sea / UK / France / GIUK Gap
  { name: 'north-atlantic', minLat: 48, maxLat: 72, minLon:-30, maxLon: 15 },
  // Indian Ocean / Arabian Sea / Bay of Bengal / Diego Garcia
  { name: 'indian-ocean',   minLat:-25, maxLat: 28, minLon: 55, maxLon:100 },
  // Western Pacific: Japan / Philippines / Guam
  { name: 'western-pacific',minLat:  5, maxLat: 50, minLon:135, maxLon:180 },
  // US East Coast naval bases: Norfolk, Mayport, King's Bay
  { name: 'us-east-coast',  minLat: 25, maxLat: 48, minLon:-85, maxLon:-55 },
];

export function isInOperationalZone(lat, lon) {
  if (lat == null || lon == null) return false;
  return OPERATIONAL_ZONES.some(
    z => lat >= z.minLat && lat <= z.maxLat && lon >= z.minLon && lon <= z.maxLon,
  );
}

export function filterAircraft(aircraft, filters) {
  return aircraft.filter(ac => {
    if (!filters.showAircraft) return false;
    // Resolve operator/origin string → full country name for consistent matching.
    // Fall back to ICAO24 hex prefix when origin_country/ownOp is absent (common with OpenSky).
    let resolvedCountry = resolveCountry(ac.country);
    if (resolvedCountry.code === '??') {
      const isoCode = icaoToCountry(ac.icao24 || '');
      if (isoCode) resolvedCountry = resolveCountry(isoCode);
    }
    const countryName = resolvedCountry.code !== '??' ? resolvedCountry.name : (ac.country || '');
    if (filters.country !== 'ALL' && countryName !== filters.country) return false;
    if (filters.alliance !== 'ALL' && getAlliance(countryName) !== filters.alliance) return false;
    // §0.17: some ADS-B sources don't emit the on_ground boolean, so fall back to
    // an altitude heuristic — below 100 ft / 30 m is considered on the ground.
    // ac.altitudeFt comes from OpenSky normalised data; ac.altitude is the raw
    // baroAltitude field (metres) from some sources.
    const likelyOnGround = ac.on_ground
      || (ac.altitudeFt != null ? ac.altitudeFt < 100 : (ac.altitude != null ? ac.altitude < 30 : false));
    if (likelyOnGround && !filters.showOnGround) return false;
    if (filters.missionType && filters.missionType !== 'ALL') {
      const cat = categorizeAircraft(ac);
      const mt = filters.missionType;
      if (mt === 'FIGHTER'     && cat !== 'Fighter')    return false;
      if (mt === 'BOMBER'      && cat !== 'Bomber')      return false;
      if (mt === 'ISR'         && cat !== 'ISR/Recon')   return false;
      if (mt === 'TANKER'      && cat !== 'Tanker')      return false;
      if (mt === 'TRANSPORT'   && cat !== 'Transport')   return false;
      if (mt === 'PATROL'      && cat !== 'Patrol')      return false;
      if (mt === 'HELICOPTER'  && cat !== 'Helicopter')  return false;
    }
    return true;
  });
}

export function filterShips(ships, filters) {
  // Map ISO-2 flag code back to country name for alliance lookup
  const FLAG_TO_NAME = {
    'US':'United States','RU':'Russia','CN':'China','GB':'United Kingdom',
    'UK':'United Kingdom','FR':'France','DE':'Germany','IL':'Israel','TR':'Turkey',
    'IR':'Iran','UA':'Ukraine','IN':'India','JP':'Japan','KR':'South Korea',
    'KP':'North Korea','AU':'Australia','CA':'Canada','NO':'Norway','NL':'Netherlands',
    'ES':'Spain','IT':'Italy','SA':'Saudi Arabia','PK':'Pakistan','TW':'Taiwan',
    'PL':'Poland','SE':'Sweden','FI':'Finland','BE':'Belgium','DK':'Denmark',
    'GR':'Greece','PT':'Portugal','RO':'Romania','CY':'Cyprus','AE':'UAE',
    'QA':'Qatar','KW':'Kuwait','BH':'Bahrain','JO':'Jordan','EG':'Egypt',
    'SG':'Singapore','MY':'Malaysia','TH':'Thailand','ID':'Indonesia','PH':'Philippines',
    'VN':'Vietnam','BR':'Brazil','ZA':'South Africa',
  };
  return ships.filter(sh => {
    if (!filters.showShips) return false;
    if (filters.alliance !== 'ALL') {
      const countryName = FLAG_TO_NAME[sh.flag] || sh.flag;
      if (getAlliance(countryName) !== filters.alliance) return false;
    }
    if (filters.country !== 'ALL') {
      // Ship 'flag' is 2-letter code; map from country name
      const flagMap = {
        'United States':'US', 'Russia':'RU', 'China':'CN',
        'United Kingdom':'GB', 'France':'FR', 'Germany':'DE',
        'Israel':'IL', 'Turkey':'TR', 'Iran':'IR', 'Ukraine':'UA',
        'India':'IN', 'Japan':'JP', 'South Korea':'KR', 'North Korea':'KP',
        'Australia':'AU', 'Canada':'CA', 'Norway':'NO', 'Netherlands':'NL',
        'Spain':'ES', 'Italy':'IT', 'Saudi Arabia':'SA', 'Pakistan':'PK',
        'Taiwan':'TW', 'Poland':'PL', 'Sweden':'SE', 'Finland':'FI',
      };
      const expectedFlag = flagMap[filters.country];
      if (expectedFlag && sh.flag !== expectedFlag) return false;
    }
    return true;
  });
}

export function filterNews(news, filters) {
  return news.filter(n => {
    if (!filters.showNews) return false;
    return true;
  });
}

// Module-level Sets used by categorizeAircraft — defined once, not per-call.
const _CAT_FIGHTER = new Set([
  'F15','F16','F18','F35','F22','F14','A10',
  'SU27','SU30','SU34','SU35','SU57','MIG29','MIG31',
  'RAFA','EUFI','EF','EF19','TPHR','JAS39','JAS3','GRPE','F2',
  'J10','J11','J15','J16','J20', // PLAAF
  'KF21','T50', // Korea, Russia
]);
const _CAT_BOMBER = new Set([
  'B52','B1','B2',
  'TU95','TU22','TU160','T22M','TU16',
  'H6', // PLAAF H-6
]);
const _CAT_TANKER = new Set(['KC135','KC46','MRTT','IL78','VC10']);
const _CAT_TRANSPORT = new Set([
  'C17','C5','C5M','C130','C130J','A400','A40M','IL76',
  'C12','C21','C32','C37','C40','VC25','AN26','AN72','AN124',
]);
const _CAT_ISR = new Set([
  'RC135','E3','E8','E2','U2','RQ4','MQ9','P8','EP3','IL20','E145','A50',
  'EA18', // EA-18G Growler (SEAD/EW)
]);

export function categorizeAircraft(ac) {
  const t = (ac.aircraftType || '').toUpperCase();

  // 1. Type-code classification — most accurate, runs first
  if (t && isHelicopter(t)) return 'Helicopter';
  if (t && _CAT_FIGHTER.has(t))   return 'Fighter';
  if (t && _CAT_BOMBER.has(t))    return 'Bomber';
  if (t && _CAT_TANKER.has(t))    return 'Tanker';
  if (t && _CAT_TRANSPORT.has(t)) return 'Transport';
  if (t && _CAT_ISR.has(t))       return 'ISR/Recon';

  // 2. Callsign prefix matching (US military callsign conventions)
  const cs = (ac.callsign || '').toUpperCase();
  // Tankers
  if (['SHELL', 'POLO', 'QUID', 'ARCO', 'SWIFT', 'JAKE60', 'JAKE7', 'IRON'].some(p => cs.startsWith(p))) return 'Tanker';
  // Bombers
  if (['RAIDR', 'DEATH', 'BONE', 'DARK', 'GHOST', 'SPIRIT'].some(p => cs.startsWith(p))) return 'Bomber';
  // Transport / Airlift
  if (['RCH', 'REACH', 'JAKE', 'CNV', 'SPAR', 'EXEC', 'ATLAS', 'HAVOC'].some(p => cs.startsWith(p))) return 'Transport';
  // ISR / Recon
  if (['DRAGON', 'COBRA', 'MAGMA', 'FORTE', 'ROVER', 'REAPER', 'HAWK'].some(p => cs.startsWith(p))) return 'ISR/Recon';
  // Naval Patrol
  if (['PAT', 'NAVY', 'MARCO', 'AWACS', 'SENTRY'].some(p => cs.startsWith(p))) return 'Patrol';

  // 3. Altitude/speed heuristics (last resort)
  if (ac.altitude > 18000) return 'ISR/Recon';
  if (ac.altitude > 10000 && (ac.velocity || 0) > 350) return 'Fighter';
  return 'Military';
}

// ── Aircraft role (from ICAO type code) ──────────────────────────────────────
// Drives the globe icon colour/silhouette and the legend. Order matters: the
// first matching role wins (e.g. KC-135 is a tanker, not a generic transport).
export const AIRCRAFT_ROLES = {
  fighter:    { label: 'Fighter / Attack', color: '#ff6b6b' },
  bomber:     { label: 'Bomber',           color: '#ff9f1c' },
  tanker:     { label: 'Tanker',           color: '#4dd4ff' },
  isr:        { label: 'ISR / AEW / MPA',  color: '#c77dff' },
  transport:  { label: 'Transport',        color: '#9be564' },
  drone:      { label: 'Drone / UAV',      color: '#f72585' },
  helicopter: { label: 'Helicopter',       color: '#7bdff2' },
  trainer:    { label: 'Trainer',          color: '#ffe066' },
  other:      { label: 'Utility, VIP & other', color: '#ffffff' },
};

const ROLE_PATTERNS = [
  ['tanker',    /^(K35[ERT]|KC135|KC10|KC46|K46|KC767|IL78|A310MRTT|MRTT|KC30|KC2|KC390|KC130|K130|VC10)$/],
  ['isr',       /^(E3[A-Z]{0,2}|E2|E2[CD]|E6|E6B|E7|E737|E8|E4|E4B|R135|RC135|RC35|P8|P8A|P3|P3C|EP3|U2|U2S|A50|IL20|IL38|TU142|TU214R|EC130|E390|GLF5|GL5T|SENT|B350|DH8E|EP3E|C12|MC12|ATLA|ATL2|P1|SH60R?)$/],
  ['drone',     /^(Q1|Q4|Q9|MQ1|MQ9|RQ4|RQ4B|MQ4|MQ4C|HRON|TB2|AKNC|MQ25|RQ170|Q25|WK45|UAV)$/],
  ['bomber',    /^(B52H?|B1B?|B2A?|B21|TU95|TU160|T160|TU22|T22M|H6K?|H6N|SU24|SU34)$/],
  ['transport', /^(B736|B737|B738|B739|B752|B762|B763|B764|A310|A319|A320|A321|A332|A333|A359|E170|E190|E35L|T204|T214|SF34|D228|D328|L410|M28|AT72|AT75|AT76|AT45|AT46|DHC6|PC6T|C17|C5M?|C130J?|C30J|C130|C160|C27J|C295|CN35|C2|C40|C32|C37|A400|A40M|IL76|AN124|A124|AN12|AN26|AN72|AN22|Y20|Y8|Y9|KC39|E390|C390|V22|CV22|MV22|C12|C21|C26|L100)$/],
  // Trainers before fighters: T-38, Hawk, L-39, M-346… are trainers, not combat jets
  ['trainer',   /^(TEX2|T6|T38|T7|T45|HAWK|PC21|PC7|PC9|G12T|G115|T34|T34T|TUCA|L39|L159|M346|AJET|ALPH|T50|K8|JL8|YK13|TB30|EPSI|DA40|DA42|SR22|C172)$/],
  ['fighter',   /^(F5|F14|F15[A-Z]{0,2}|F16[A-Z]?|F18[A-Z]?|FA18|F22|F35[ABC]?|F117|A10C?|AV8B?|HAR|EUFI|EF19|TPHR|TYPH|RFAL|RAFA|GRIF|JAS3|JAS39|GRPE|TOR|TORN|M2000|MIR2|MG29|MIG29|MG31|MIG31|SU25|SU27|SU30|SU33|SU35|SU57|J10|J11|J15|J16|J20|J31|JF17|KF21|EA18|EA18G|EA6B)$/],
];

export function getAircraftRole(typeCode = '') {
  if (isHelicopter(typeCode)) return 'helicopter';
  const code = String(typeCode).trim().toUpperCase().replace(/[-\s]/g, '');
  if (!code) return 'other';
  for (const [role, re] of ROLE_PATTERNS) if (re.test(code)) return role;
  return 'other';
}

// ── Notable flights ──────────────────────────────────────────────────────────
// Rare, newsworthy airborne aircraft worth a toast: emergency squawks,
// strategic bombers, nuclear command posts and strategic ISR/AEW platforms.
const RE_DOOMSDAY = /^(E4|E4B|E6|E6B)$/;
const RE_STRAT_BOMBER = /^(B52H?|B1B?|B2A?|B21|TU95|TU160|T160|TU22|T22M|H6K?|H6N)$/;
const RE_STRAT_ISR = /^(R135|RC135|RC35|U2|U2S|Q4|RQ4|RQ4B|MQ4|MQ4C|E3[A-Z]{0,2}|E7|E737|E8|A50|IL20)$/;
const SQUAWK_REASONS = { '7500': 'HIJACK SQUAWK 7500', '7600': 'RADIO FAILURE SQUAWK 7600', '7700': 'EMERGENCY SQUAWK 7700' };

/** Returns `{ level, reason }` for a notable airborne aircraft, else null. */
export function getNotableFlight(ac) {
  if (!ac || ac.on_ground) return null;
  const sq = String(ac.squawk || '').trim();
  if (SQUAWK_REASONS[sq]) return { level: 'critical', reason: SQUAWK_REASONS[sq] };
  const code = String(ac.aircraftType || '').trim().toUpperCase().replace(/[-\s]/g, '');
  if (RE_DOOMSDAY.test(code))      return { level: 'high',   reason: 'Nuclear command post airborne' };
  if (RE_STRAT_BOMBER.test(code))  return { level: 'high',   reason: 'Strategic bomber airborne' };
  if (RE_STRAT_ISR.test(code))     return { level: 'medium', reason: 'Strategic ISR / AEW airborne' };
  return null;
}
