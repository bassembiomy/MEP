/** Names of rooms on architectural plans, English and Arabic, and what each discipline makes of them. */
export type RoomKind =
  | 'bedroom' | 'living' | 'dining' | 'kitchen' | 'bathroom' | 'toilet' | 'office' | 'meeting' | 'classroom' | 'computer' | 'corridor' | 'lobby'
  | 'shop' | 'restaurant' | 'store' | 'laundry' | 'mechanical' | 'electrical' | 'server' | 'garage' | 'stair' | 'lift' | 'shaft' | 'balcony' | 'other';

interface KindDef {
  label: string;
  match: RegExp;
  /** Space type of the cooling load; null = normally without cooling. */
  hvac: string | null;
  /** Room type of the fire project; null = not a room there. */
  fire: string | null;
}

// spellings of alef, taa marbuta and yaa vary from office to office
const fold = (t: string): string => t.replace(/[\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const plain = (t: string): string => t.replace(/\s+/g, ' ').trim();

// Whole words. The first kind that matches wins, so the more special names come first.
const w = (en: string, ar: string): RegExp => new RegExp(`(?:^|[^a-z])(?:${en})(?![a-z])|(?:^|[^\\u0600-\\u06ff])(?:ال)?(?:${fold(ar)})(?![\\u0600-\\u06ff])`, 'i');

export const ROOM_KINDS: Record<RoomKind, KindDef> = {
  stair: { label: 'Stair', match: w('stairs?|stair ?case|stair ?well', 'سلم|سلالم|درج|بئر السلم'), hvac: null, fire: null },
  lift: { label: 'Lift', match: w('lifts?|elevators?', 'مصعد|مصاعد|اسانسير|أسانسير'), hvac: null, fire: 'lift' },
  shaft: { label: 'Shaft', match: w('shafts?|ducts?|riser|plumbing duct|light ?well|sky ?light', 'منور|شفت|مناور'), hvac: null, fire: 'shaft' },
  garage: { label: 'Garage', match: w('garages?|parking|car ?park', 'جراج|كراج|موقف سيارات|مواقف'), hvac: null, fire: 'parking' },
  electrical: { label: 'Electrical room', match: w('elec(?:trical|tric|\\.)?(?: room| rm)?|switch ?gear|meters? room', 'غرفة كهرباء|غرفة الكهرباء|كهرباء'), hvac: null, fire: 'electrical' },
  server: { label: 'Server room', match: w('servers?(?: room)?|data (?:room|cent(?:er|re))|telecom|it room|low current', 'سيرفر|غرفة الاتصالات|اتصالات'), hvac: null, fire: 'telecom' },
  mechanical: { label: 'Mechanical room', match: w('mech(?:anical|\\.)?|pumps?(?: room)?|boiler|chiller|ahu(?: room)?|plant room|tank room', 'غرفة طلمبات|غرفة الطلمبات|طلمبات|غرفة ميكانيكا|مضخات'), hvac: null, fire: 'mechanical' },
  laundry: { label: 'Laundry', match: w('laundry|utility', 'غسيل|غرفة غسيل|مغسلة'), hvac: null, fire: 'laundry' },
  bathroom: { label: 'Bathroom', match: w('bath(?: ?rooms?)?|ensuite|en-suite|shower room', 'حمام|حمامات'), hvac: null, fire: 'toilet' },
  toilet: { label: 'Toilets', match: w('toilets?|w\\.?c\\.?s?|lavator(?:y|ies)|powder(?: room)?|wash ?rooms?|rest ?rooms?|ladies|gents|ablution', 'دورة مياه|دورات مياه|دورة المياه|تواليت|وضوء'), hvac: 'toilet-private', fire: 'toilet' },
  kitchen: { label: 'Kitchen', match: w('kitchen(?:ette)?s?|pantry|kit\\.', 'مطبخ|مطابخ|اوفيس|أوفيس'), hvac: null, fire: 'kitchen' },
  store: { label: 'Store', match: w('stores?|storage|closets?|dressing|wardrobe|archive', 'مخزن|مخازن|دريسنج|ملابس|ارشيف|أرشيف'), hvac: null, fire: 'storage' },
  balcony: { label: 'Balcony or terrace', match: w('balcon(?:y|ies)|terraces?|roof garden|garden|patio|open to below|void', 'بلكونة|بلكونه|تراس|شرفة|حديقة|فراغ'), hvac: null, fire: null },
  corridor: { label: 'Corridor', match: w('corridors?|passages?|hall ?way|gallery', 'طرقة|طرقه|ممر|موزع'), hvac: 'corridor', fire: 'corridor' },
  lobby: { label: 'Lobby or reception desk', match: w('lobb(?:y|ies)|entrance|foyer|waiting(?: area)?|main hall', 'مدخل|لوبي|بهو|انتظار'), hvac: 'lobby', fire: 'corridor' },
  restaurant: { label: 'Restaurant', match: w('restaurants?|caf(?:e|é|eteria)|food court', 'مطعم|كافيه|كافتيريا'), hvac: 'restaurant-dining', fire: 'restaurant' },
  shop: { label: 'Shop', match: w('shops?|retail|show ?room|pharmacy|mall', 'محل|محلات|معرض|صيدلية'), hvac: 'retail', fire: 'retail' },
  classroom: { label: 'Classroom', match: w('class ?rooms?|lecture(?: hall)?|training', 'فصل|فصول|مدرج|قاعة تدريب|قاعة محاضرات'), hvac: 'classroom', fire: 'classroom' },
  computer: { label: 'Computer room', match: w('computers?(?: lab| room)?', 'معمل حاسب|حاسب الي|معمل كمبيوتر'), hvac: 'computer-lab', fire: 'classroom' },
  meeting: { label: 'Meeting room', match: w('meetings?(?: room)?|conference|board ?room', 'اجتماعات|غرفة اجتماعات|قاعة اجتماعات'), hvac: 'conference', fire: 'office' },
  office: { label: 'Office', match: w('offices?|manager|secretar(?:y|ies)|open space|work ?space|admin(?:istration)?|clinic|exam room', 'مكتب|مكاتب|مدير|سكرتارية|ادارة|إدارة|عيادة'), hvac: 'office', fire: 'office' },
  dining: { label: 'Dining room', match: w('dining(?: room| area)?', 'سفرة|سفره|طعام|غرفة طعام'), hvac: 'dwelling', fire: 'residential' },
  bedroom: { label: 'Bedroom', match: w('(?:master |guest |kids? )?bed ?rooms?|master|b\\.?r\\.?|maid(?:\'?s)?(?: room)?|guest(?: room)?|nanny', 'نوم|غرفة نوم|غ نوم|غ\\. ?نوم|خادمة|ماستر|اطفال|أطفال'), hvac: 'dwelling', fire: 'residential' },
  living: { label: 'Living room or reception', match: w('living(?: room| area)?|reception|salon|saloon|family(?: room)?|sitting(?: room)?|halls?|majlis|tv(?: room)?', 'معيشة|معيشه|ريسبشن|استقبال|صالة|صاله|صالون|مجلس'), hvac: 'dwelling', fire: 'residential' },
  other: { label: 'Other', match: /$^/, hvac: 'office', fire: 'custom' }
};
export const KIND_LIST = Object.keys(ROOM_KINDS) as RoomKind[];

export function kindOf(text: string): RoomKind {
  const t = fold(plain(text));
  return KIND_LIST.find((k) => ROOM_KINDS[k].match.test(t)) ?? 'other';
}

/** The line of a text that can be the name of a room, or null (sizes, levels, door and window marks). */
export function nameIn(text: string): string | null {
  for (const line of text.split(/\r?\n|\\P/)) {
    const t = plain(line);
    if (t.length < 2 || t.length > 40) continue;
    if (kindOf(t) !== 'other') return t;
    if (!/[a-z\u0600-\u06ff]{3}/i.test(t)) continue;
    if (/^(?:up|dn|down|ffl|ssl|fl|rl|sec(?:tion)?|elev|scale|north|area|axis|detail|see|note|no\.?|typ\.?)\b/i.test(t)) continue;
    if (/\d\s*(?:mm|cm|m2|m²|sqm|sq\.?m|m)\b/i.test(t) || /[=@%:]/.test(t)) continue;
    return t;
  }
  return null;
}
