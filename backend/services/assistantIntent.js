const normalizeAssistantText = (value) => String(value || '')
  .normalize('NFKD')
  .replace(/\p{Diacritic}/gu, '')
  .toLowerCase()
  .replace(/[’']/g, ' ')
  .replace(/[^a-z0-9\s-]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const isContextualFollowup = (value) => {
  const text = normalizeAssistantText(value);
  const wordCount = text.split(' ').filter(Boolean).length;
  return wordCount <= 5 && (
    /^(yes|yep|no|okay|ok|still|again|it|that|this|those|them|what about|how about|and then|yego|oya|none se|ndabikoze|ibi|icyo)\b/.test(text)
    || /\b(still|again|same|biracyanga|ni byo|ibyo nabikoze)\b/.test(text)
  );
};

const isTroubleshootingMessage = (text) => (
  /\b(problem|issue|trouble|troubleshoot|fail(?:ed|ing)?|error|broken|cannot|can t|unable|blocked|rejected|invalid|not working|doesn t work|won t|why|kuki|ikibazo|ikosa|byanze|yanze|biracyanga|ntikora|ntibikora|ntibyemera|ntikemera|ntiri gusoma|ntibisoma|sinshobora|nanga)\b/.test(text)
);

const classifyText = (message, role) => {
  const text = normalizeAssistantText(message);
  if (!text) return 'GENERAL_QUESTION';

  const hasHowTo = /\b(how do i|how can i|how to|how should i|ni gute|nakora nte|nabigenza nte|nabona nte|namenya nte)\b/.test(text);
  const hasQuestion = /\b(what|which|where|when|who|why|can i|is there|ni iki|ese|kuki)\b/.test(text);
  const isTroubleshooting = isTroubleshootingMessage(text);
  const hasQr = /\b(qr|quick response)\b/.test(text);
  const hasBarcode = /\b(barcode|bar code|copy code|scan|scanner|gusoma|isoma|ntiri gusoma|ntibisoma)\b/.test(text);
  const hasExcel = /\b(excel|spreadsheet|xlsx|bulk import|import books|import)\b/.test(text);
  const hasReturn = /\b(return|returning|returned|gusubiza|gusubiza|garura|kugarura|cyatakaye|yataye|lost|damage|damaged|needs repair)\b/.test(text);
  const hasBorrow = /\b(borrow|borrowing|borrowed|loan|loans|borrowings|checkout|gutira|gutire|gutitira|borrow return)\b/.test(text);
  const hasBook = /\b(book|books|title|titles|catalog|catalogue|copy|copies|shelf|location|availability|available|ahari|aho|giherereye|igitabo|ibitabo|kopi)\b/.test(text);
  const hasUser = /\b(user|users|member|members|account|accounts|profile|password|student|students|teacher|teachers|staff|guest|konti|umunyeshuri|abanyeshuri|mwarimu|abarimu)\b/.test(text);
  const hasEducation = /\b(education|educational|class|classes|combination|program|level|transfer|promote|graduate|student transfer|ishuri|icyiciro|urwego|himura|kwimura)\b/.test(text);
  const hasEbook = /\b(e-book|ebooks|ebook|digital book|reader|ibitabo bya digital|gusoma e book)\b/.test(text);
  const hasReport = /\b(report|reports|statistics|analytics|dashboard|overdue|most borrowed|ibarurishamibare|raporo|byarengeje igihe)\b/.test(text);
  const hasSettings = /\b(setting|settings|shelf|shelves|shelf location|theme|appearance|igenamiterere|aho ibitabo bibikwa)\b/.test(text);
  const hasFine = /\b(fine|fines|payment|payments|pay|paid|balance|owe|owed|owing|outstanding|compensation|amafaranga|ihazabu)\b/.test(text);
  const hasNotifications = /\b(notification|notifications|message|messages|ubutumwa)\b/.test(text);
  const hasCatalogSetup = /\b(category|categories|subject|subjects|language|languages|icyiciro|isomo|indimi)\b/.test(text);
  const hasSystemError = /\b(api|http|sql|database|server|500|internal server|connection|system error|technical error)\b/.test(text);
  const hasIdentifier = /\b[A-Z]{1,8}[-_]?\d{3,}\b/i.test(String(message || ''));
  const hasLookupVerb = /\b(check|look up|lookup|find|search|show|tell me|status|available|exists|currently|active|inactive|blocked|how many|count|total|amakuru|reba|shakisha|nshaka|gushaka|bihari|bingahe|zingahe|umubare|giherereye|ahari)\b/.test(text);
  const actionVerb = /\b(add|create|edit|update|delete|remove|block|unblock|approve|reject|transfer|graduate|import|upload|assign|change|set)\b/.test(text)
    || /\b(onger\w*|hindur\w*|cung\w*|siba\w*|himur\w*|kwimur\w*)\b/.test(text);
  const hasActionTarget = hasBook || hasUser || hasEducation || hasReturn || hasBorrow || hasEbook || hasSettings || hasReport;

  if (/\b(my account|my profile|konti yanjye|status yanjye)\b/.test(text) && hasLookupVerb) return 'DATA_LOOKUP';
  if (/\b(my account|my profile|my password|konti yanjye|umwirondoro wanjye)\b/.test(text)
      && (hasHowTo || hasQuestion || actionVerb || hasLookupVerb)) return 'SELF_ACCOUNT_HELP';
  if (hasSystemError && (isTroubleshooting || /\b(error|500|failed|not working|unable)\b/.test(text))) {
    return 'SYSTEM_ERROR';
  }
  if (isTroubleshooting) {
    if (hasQr || hasBarcode) return 'BARCODE_HELP';
    if (hasExcel) return 'EXCEL_IMPORT_HELP';
    if (hasFine) return 'FINES_HELP';
    if (hasNotifications) return 'NOTIFICATIONS_HELP';
    if (hasCatalogSetup && actionVerb) return 'CATALOG_CONFIGURATION_HELP';
    return 'TROUBLESHOOTING';
  }
  if (hasIdentifier && hasLookupVerb) return 'DATA_LOOKUP';
  if (hasBook && hasLookupVerb && /["'][^"']{2,}["']/.test(String(message || ''))) return 'DATA_LOOKUP';
  if (hasQr && (hasHowTo || hasQuestion || actionVerb || hasLookupVerb || /\b(my|mine|own|yours|yanjye)\b/.test(text))) {
    return 'QR_CARD_HELP';
  }
  if (hasBarcode) return 'BARCODE_HELP';
  if (hasExcel) return 'EXCEL_IMPORT_HELP';
  if (hasFine) return 'FINES_HELP';
  if (hasNotifications) return 'NOTIFICATIONS_HELP';
  if (hasCatalogSetup && actionVerb) return 'CATALOG_CONFIGURATION_HELP';
  if (hasEducation && (hasHowTo || hasQuestion || actionVerb || /\btransfer|promote|graduate|himura|kwimura\b/.test(text))) {
    return actionVerb && !hasHowTo ? 'ACTION_REQUEST' : 'EDUCATIONAL_STRUCTURE_HELP';
  }
  if (hasSettings && (hasHowTo || hasQuestion || actionVerb || /\bmanage|change|edit|shelf\b/.test(text))) {
    return actionVerb && !hasHowTo ? 'ACTION_REQUEST' : 'SETTINGS_HELP';
  }
  if (hasReport && (hasHowTo || hasQuestion || hasLookupVerb)) return 'REPORTS_HELP';
  if (hasEbook) {
    return actionVerb && !hasHowTo && !isLibraryAdminRole(role) ? 'ACTION_REQUEST' : 'EBOOK_MANAGEMENT';
  }
  if (hasUser && (hasHowTo || hasQuestion || actionVerb || /\bmanage|block|approve|account request\b/.test(text))) {
    return actionVerb && !hasHowTo ? 'ACTION_REQUEST' : 'USER_MANAGEMENT';
  }
  if (hasReturn) return hasHowTo ? 'RETURNING_HELP' : (hasBorrow ? 'BORROWING_HELP' : 'RETURNING_HELP');
  if (hasBorrow) {
    if ((hasLookupVerb && hasIdentifier) || /\b(my|mine|my own|yanjye)\b/.test(text)) return 'DATA_LOOKUP';
    return 'BORROWING_HELP';
  }
  if (hasBook && (hasHowTo || hasQuestion || actionVerb || hasLookupVerb)) {
    if (hasIdentifier && hasLookupVerb) return 'DATA_LOOKUP';
    return actionVerb && !hasHowTo ? 'ACTION_REQUEST' : 'BOOK_MANAGEMENT';
  }
  if (hasIdentifier && hasLookupVerb) return 'DATA_LOOKUP';
  if (actionVerb && hasActionTarget && isLibraryAdminRole(role) && !hasHowTo) return 'ACTION_REQUEST';
  return 'GENERAL_QUESTION';
};

const classifyAssistantIntent = ({ message, role, conversation = [] } = {}) => {
  const currentIntent = classifyText(message, String(role || '').toUpperCase());
  if (currentIntent !== 'GENERAL_QUESTION') return currentIntent;

  const normalizedMessage = normalizeAssistantText(message);
  const isShortFollowup = isContextualFollowup(normalizedMessage);
  if (!isShortFollowup || !Array.isArray(conversation)) return currentIntent;

  const priorUserMessages = conversation
    .filter((entry) => entry?.role === 'user' && typeof entry.content === 'string')
    .slice(-3)
    .reverse();

  for (const entry of priorUserMessages) {
    const priorIntent = classifyText(entry.content, String(role || '').toUpperCase());
    if (priorIntent !== 'GENERAL_QUESTION' && priorIntent !== 'ACTION_REQUEST') return priorIntent;
  }
  return currentIntent;
};

module.exports = {
  classifyAssistantIntent,
  normalizeAssistantText,
  isContextualFollowup,
  isTroubleshootingMessage,
};
const { isLibraryAdminRole } = require('../utils/userRoles');

