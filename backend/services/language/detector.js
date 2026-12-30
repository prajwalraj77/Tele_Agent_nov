// ============================================================
// LANGUAGE DETECTOR
// ============================================================
// Detects the language of customer speech for the Tejo EV voice agent.
// Supports: Kannada (kn), Hindi (hi), Tamil (ta), Telugu (te),
// Malayalam (ml), Marathi (mr), English (en).
// Also recognizes unsupported: Bengali (bn), Gujarati (gu).
// ============================================================

const SUPPORTED_LANGUAGES = ['kn', 'hi', 'ta', 'te', 'ml', 'mr', 'en'];
const ALL_SCRIPT_LANGUAGES = ['kn', 'hi', 'ta', 'te', 'ml', 'mr', 'bn', 'gu'];

// Unicode script ranges for Indian languages
const SCRIPT_RANGES = {
  kn: [0x0C80, 0x0CFF],    // Kannada
  hi: [0x0900, 0x097F],    // Devanagari (Hindi, Marathi)
  ta: [0x0B80, 0x0BFF],    // Tamil
  te: [0x0C00, 0x0C7F],    // Telugu
  ml: [0x0D00, 0x0D7F],    // Malayalam
  mr: [0x0900, 0x097F],    // Devanagari (Marathi shares with Hindi)
  bn: [0x0980, 0x09FF],    // Bengali
  gu: [0x0A80, 0x0AFF],    // Gujarati
};

// Non-Indian script ranges (unsupported scripts).
// Characters from these scripts are scored separately so that
// non-Indian languages (Spanish, Korean, etc.) are not silently
// treated as Kannada when no Indian script matches.
const NON_INDIAN_SCRIPT_RANGES = {
  lat: [0x0000, 0x007F],     // Basic Latin
  lat_ext: [0x0080, 0x00FF], // Latin-1 Supplement
  hangul: [0xAC00, 0xD7AF],  // Hangul Syllables
  hangul_jamo: [0x1100, 0x11FF], // Hangul Jamo
  cyrillic: [0x0400, 0x04FF], // Cyrillic
  arabic: [0x0600, 0x06FF],   // Arabic
};

const INDIAN_SCRIPT_LANGS = ['kn', 'hi', 'ta', 'te', 'ml', 'mr', 'bn', 'gu'];

const MARKERS = {
  kn: ['ನಾನು', 'ನೀವು', 'ಇದು', 'ಹೌದು', 'ಇಲ್ಲ', 'ಬೇಕು', 'ಬೆಡ', 'ಯಾರ್', 'ಹೇಗ', 'ಏನು', 'ಎಲ್ಲ', 'ಒಂದು', 'ಎಂತಾ', 'ಹೆಚ್ಚು', 'ಕಡಿಮೆ', 'ಹೇಗೆ', 'ಎಕ್ಕ', 'ಯಾವ', 'ಯಾವುದೇ', 'ಯಾವೂದೂ', 'ಹೀಗೇ', 'ಆಗೇ'],
  hi: ['मैं', 'आप', 'यह', 'है', 'हूँ', 'चाहिए', 'नहीं', 'क्या', 'कैसे', 'कौन', 'कहाँ', 'कब', 'क्यों', 'तो', 'और', 'या', 'पर', 'यह', 'वह', 'ये', 'वो', 'मेरा', 'तेरा', 'हमारा', 'आपका', 'अच्छा', 'ठीक', 'बढ़िया', 'बुरा', 'नया', 'पुराना', 'बड़ा', 'छोटा'],
  ta: ['நான்', 'நீ', 'இது', 'ஆம்', 'இல்லை', 'வேணும்', 'வேண்டாம்', 'என்று', 'எப்படி', 'என்', 'யார்', 'யாரு', 'எவ்ளோ', 'எந்த', 'எது', 'அது', 'இது', 'நமக்கு', 'உங்களுக்கு', 'என்', 'உன்', 'அன்', 'அவன்', 'அவள்', 'அவர்கள்', 'நாங்கள்', 'நீங்கள்', 'அவர்கள்', 'நல்ல', 'கெட்ட', 'பெரிது', 'சிறிது'],
  te: ['నేను', 'నువ్వు', 'ఇది', 'అవును', 'లేదు', 'కావాలి', 'కాదు', 'ఎంతి', 'ఎలా', 'ఎవరు', 'ఎక్కడ', 'ఎప్పుడు', 'ఎందుకు', 'మరో', 'మత', 'కోసం', 'నా', 'మీ', 'మన', 'నామా', 'మనము', 'అది', 'ఇది', 'అవుడు', 'ఆమె', 'వారు', 'మనము', 'మీరూ', 'మల్ము', 'మంచి', 'చెడు', 'పెద్ద', 'చిన్న'],
  ml: ['ഞാൻ', 'നീ', 'ഇത്', 'അതെ', 'ഇല്ല', 'വേണാം', 'വേണ്ട', 'എന്ത്', 'എങ്ങനെ', 'എവിടെ', 'എപ്പോൾ', 'എന്തുകൊണ്ട്', 'ആര്', 'എവിടെ', 'എന്തിന്', 'എങ്ങനെയാണ്', 'ഞാൻ', 'നമ്മൾ', 'നിങ്ങൾ', 'അവർ', 'എനിക്ക്', 'നിങ്ങൾക്ക്', 'നല്ല', 'ചെറുത്', 'വലുത്'],
  mr: ['मी', 'तुम्ही', 'हे', 'आहे', 'नाही', 'पाहिजे', 'नको', 'कशा', 'कसे', 'कोण', 'कुठे', 'केव्हा', 'का', 'पण', 'आणि', 'किंवा', 'वर', 'खाली', 'माझा', 'तुझा', 'आमचा', 'तुमचा', 'चांगले', 'वाईट', 'नवीन', 'जुन्या', 'मोठे', 'लहान'],
  en: ['i', 'you', 'he', 'she', 'it', 'we', 'they', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must', 'this', 'that', 'these', 'those', 'here', 'there', 'where', 'when', 'why', 'how', 'what', 'which', 'who', 'whom', 'whose', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'mine', 'yours', 'hers', 'ours', 'theirs'],
};

const HI_DISCRIMINATORS = [
  'है', 'हैं', 'था', 'थे', 'की', 'के', 'का', 'को', 'से', 'में',
  'और', 'या', 'पर', 'यह', 'वह', 'ये', 'वो', 'कौन', 'क्या', 'कब',
  'कहाँ', 'कैसे', 'कितना', 'क्यों', 'तो', 'भी', 'ही', 'ही', 'ही',
  'मेरा', 'तेरा', 'हमारा', 'आपका', 'अच्छा', 'ठीक', 'बढ़िया', 'बुरा',
  'हूँ', 'है', 'था', 'थी', 'थे', 'थीं', 'होंगे', 'होंगी', 'होगा',
  'करता', 'करती', 'करते', 'किया', 'करी', 'किए', 'करूँगा', 'करूँगी',
  'चाहता', 'चाहती', 'चाहते', 'चाहिए', 'मिलता', 'मिलती', 'मिलते',
  'जाता', 'जाती', 'जाते', 'गया', 'गयी', 'गए', 'आता', 'आती', 'आते',
  'आया', 'आयी', 'आए', 'होता', 'होती', 'होते', 'था', 'थी', 'थे'
];

const MR_DISCRIMINATORS = [
  'आहे', 'आहेत', 'होते', 'होता', 'ची', 'चा', 'चे', 'ला', 'मध्ये', 'कसे',
  'आणि', 'किंवा', 'वर', 'खाली', 'माझा', 'तुझा', 'आमचा', 'तुमचा',
  'चांगले', 'वाईट', 'नवीन', 'जुन्या', 'मोठे', 'लहान', 'पण', 'तर',
  'आता', 'उशिरा', 'लवकर', 'म्हणजे', 'असे', 'असेले', 'असेल', 'असतील',
  'होते', 'होती', 'होतील', 'होईल', 'झाला', 'झाली', 'झाले',
  'करतो', 'करते', 'केला', 'केली', 'केले', 'येईल', 'गेलो', 'गेली',
  'आहे', 'होते', 'होईल', 'झालेल', 'करेन', 'करत', 'करताना'
];

const TECHNICAL_STOPLIST = new Set([
  'e4', 'pro', 'x1', 'x4', 'e4 pro', 'e4 x1', 'e4 x4',
  'test ride', 'testride', 'test-ride',
  'booking', 'book', 'booked', 'bookings',
  'price', 'price range', 'cost', 'costs', 'expensive', 'cheap', 'affordable',
  'battery', 'batteries', 'charge', 'charging', 'charger', 'charges', 'charged',
  'range', 'km', 'kilometer', 'mile', 'miles',
  'showroom', 'showrooms', 'dealer', 'dealers',
  'warranty', 'warranties', 'service', 'servicing', 'maintenance',
  'scooter', 'scooters', 'bike', 'bikes', 'ev', 'evs', 'electric',
  'variant', 'variants', 'model', 'models', 'color', 'colors', 'colour',
  'feature', 'features', 'spec', 'specs', 'specification', 'specifications',
  'delivery', 'deliver', 'delivered', 'available', 'availability', 'stock',
  'emi', 'loan', 'finance', 'financing', 'down payment', 'downpayment',
  'insurance', 'insure', 'insured', 'registration', 'register', 'registered',
  'test', 'demo', 'demonstration', 'drive', 'driving', 'ride', 'riding',
  'booking', 'reserve', 'reserved', 'reservation', 'appointment', 'schedule',
  'contact', 'call', 'calling', 'called', 'phone', 'number', 'mobile',
  'email', 'mail', 'address', 'location', 'city', 'state', 'pincode', 'zip',
  'name', 'names', 'customer', 'client', 'user', 'buyer', 'owner',
  'sale', 'sales', 'sell', 'selling', 'sold', 'buy', 'buying', 'bought',
  'purchase', 'purchasing', 'purchased', 'order', 'orders', 'ordered',
  'cancel', 'cancelled', 'cancellation', 'refund', 'return', 'exchange',
  'complaint', 'issue', 'problem', 'help', 'support', 'assist', 'assistance',
  'query', 'question', 'answer', 'information', 'info', 'details', 'detail',
  'yes', 'no', 'yeah', 'yep', 'nope', 'nah', 'ok', 'okay', 'sure', 'fine',
  'maybe', 'perhaps', 'probably', 'definitely', 'certainly', 'absolutely',
  'right', 'correct', 'wrong', 'incorrect', 'true', 'false', 'exactly',
  'actually', 'basically', 'literally', 'seriously', 'really', 'honestly',
  'thank', 'thanks', 'thx', 'welcome', 'please', 'pls', 'plz', 'sorry',
  'sorry', 'excuse', 'pardon', 'nevermind', 'never mind', 'whatever',
]);

const AMBIGUOUS_STOPLIST = new Set([
  'ok', 'okay', 'yes', 'no', 'hi', 'hello', 'hey', 'hmm', 'uh', 'uhm',
  'er', 'ah', 'oh', 'wow', 'cool', 'nice', 'good', 'great', 'fine',
  'okay', 'ok', 'k', 'kk', 'hmm', 'uh', 'uhm', 'er', 'ah', 'oh',
  'wow', 'cool', 'nice', 'good', 'great', 'fine', 'alright', 'alrighty',
  'sure', 'surely', 'definitely', 'certainly', 'absolutely', 'exactly',
  'perfect', 'perfectly', 'great', 'awesome', 'amazing', 'fantastic',
  'wonderful', 'excellent', 'terrible', 'awful', 'horrible', 'bad',
  'poor', 'disappointing', 'disappointed', 'unhappy', 'unsatisfied',
  'satisfied', 'happy', 'pleased', 'delighted', 'thrilled', 'excited',
  'interested', 'curious', 'intrigued', 'fascinated', 'amazed', 'surprised',
  'surprising', 'unexpected', 'expected', 'predictable', 'obvious',
  'clear', 'unclear', 'confusing', 'confused', 'understand', 'understood',
  'explain', 'explained', 'clarify', 'clarified', 'clear', 'cleared',
  'question', 'query', 'ask', 'asked', 'answer', 'answered', 'reply',
  'replied', 'response', 'respond', 'responded', 'message', 'messages',
  'chat', 'chatting', 'talk', 'talking', 'speak', 'speaking', 'said',
  'say', 'tell', 'told', 'hear', 'heard', 'listen', 'listened', 'listen',
  'voice', 'audio', 'sound', 'hear', 'heard', 'loud', 'quiet', 'clear',
  'unclear', 'noisy', 'disturbance', 'interruption', 'interrupted',
  'connection', 'connected', 'disconnected', 'network', 'signal', 'wifi',
  'internet', 'data', 'mobile', 'phone', 'call', 'calling', 'called',
  'video', 'camera', 'mic', 'microphone', 'speaker', 'headphone', 'headset',
  'bluetooth', 'device', 'app', 'application', 'software', 'update',
  'install', 'installed', 'uninstall', 'uninstalling', 'restart', 'reboot',
  'login', 'logout', 'signin', 'signout', 'password', 'username', 'email',
  'otp', 'verification', 'verify', 'verified', 'authentication', 'auth',
  'account', 'profile', 'settings', 'preferences', 'notification', 'notifications',
  'alert', 'alerts', 'reminder', 'reminders', 'schedule', 'scheduled',
  'calendar', 'date', 'time', 'today', 'tomorrow', 'yesterday', 'week',
  'month', 'year', 'morning', 'evening', 'afternoon', 'night', 'midnight',
  'am', 'pm', 'hour', 'minute', 'second', 'o\'clock', 'oclock', 'sharp',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'january', 'february',
  'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'may',
  'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
]);

const LANGUAGE_KEYWORDS = {
  kn: ['ಕನ್ನಡ', 'kannada'],
  hi: ['हिंदी', 'हिन्दी', 'hindi'],
  ta: ['தமிழ்', 'tamil'],
  te: ['తెలుగు', 'telugu'],
  ml: ['മലയാളം', 'മലയാളത്തിൽ', 'malayalam'],
  mr: ['मराठी', 'marathi'],
  en: ['english', 'इंग्लिश'],
};

const SPEECH_KEYWORDS = [
  'speak', 'talk', 'बोलो', 'बोलें', 'बोले', 'बोलू', 'बोला', 'matlab', 'matladu',
  'ಮಾತನಾಡಿ', 'ಮಾತು', 'ಬೋಲಿ', 'ಭಾಷೆ',
  'పேசు', 'మాట్లాడు',
  'பேசு', 'பேசுங்கள்', 'மொழி',
  'സംസാരിക്കൂ',
  'மாத்திலேடு', 'மாத்திலேடு', 'மൊழி',
  'speak in', 'talk in',
];

function detectExplicitRequest(text) {
  if (!text || typeof text !== 'string') return null;

  const clean = text.toLowerCase().trim();
  const words = clean.split(/\s+/);

  let detectedLang = null;
  for (const [lang, keywords] of Object.entries(LANGUAGE_KEYWORDS)) {
    for (const kw of keywords) {
      if (clean.includes(kw.toLowerCase())) {
        detectedLang = lang;
        break;
      }
    }
    if (detectedLang) break;
  }

  if (!detectedLang) return null;

  for (const kw of SPEECH_KEYWORDS) {
    if (clean.includes(kw.toLowerCase())) {
      return detectedLang;
    }
  }

  return null;
}

function isTechnicalTermsOnly(text) {
  const words = text.toLowerCase().trim().split(/\s+/);
  if (words.length === 0) return false;
  const nonAmbiguousWords = words.filter(w => !AMBIGUOUS_STOPLIST.has(w));
  if (nonAmbiguousWords.length === 0) return false;
  return nonAmbiguousWords.every(w => TECHNICAL_STOPLIST.has(w));
}

function isAmbiguous(text) {
  const words = text.toLowerCase().trim().split(/\s+/);
  return words.length === 0 || words.every(w => AMBIGUOUS_STOPLIST.has(w));
}

function detectLanguage(text) {
  if (!text || typeof text !== 'string') {
    return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: 0, evidence: [] };
  }

  const clean = text.trim();
  if (clean.length < 2) {
    return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: 0, evidence: [] };
  }

  const explicit = detectExplicitRequest(clean);
  if (explicit) {
    return { language: explicit, confidence: 'high', outcome: 'EXPLICIT_REQUEST', score: 100, evidence: ['explicit_request'] };
  }

  let words = clean.toLowerCase().split(/\s+/);

  // Single-word utterances: too short to determine language reliably.
  // Only common ambiguity markers (3+ chars) are treated as ambiguous.
  if (words.length === 1) {
    const w = words[0];
    if (w.length >= 3 && AMBIGUOUS_STOPLIST.has(w)) {
      return { language: null, confidence: 'none', outcome: 'AMBIGUOUS', score: 0, evidence: ['ambiguous'] };
    }
    return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: 0, evidence: ['short_utterance'] };
  }

  // Multi-word utterances where every word is an ambiguity marker.
  if (words.every(w => AMBIGUOUS_STOPLIST.has(w))) {
    return { language: null, confidence: 'none', outcome: 'AMBIGUOUS', score: 0, evidence: ['ambiguous'] };
  }

  // Short English utterances (2-3 words) with clear English markers can be
  // detected without requiring 4+ words. This covers phrases like "I can",
  // "I am", "I want" that are unambiguous English but shorter than the
  // general 4-word minimum.
  if (words.length >= 2 && words.length < 4) {
    const enMarkerCount = words.filter(w => MARKERS.en.includes(w)).length;
    if (enMarkerCount >= 2) {
      return {
        language: 'en',
        confidence: 'medium',
        outcome: 'SUPPORTED_MEDIUM',
        score: enMarkerCount * 2,
        evidence: ['en:' + (enMarkerCount * 2)],
      };
    }
  }

  // Ignore short utterances (fewer than 4 words = under ~1 second of speech).
  // Filler sounds, greetings, and single-word responses cannot establish
  // customer language with sufficient confidence.
  if (words.length < 4) {
    return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: 0, evidence: ['short_utterance'] };
  }

  if (isTechnicalTermsOnly(clean)) {
    return { language: null, confidence: 'none', outcome: 'TECHNICAL_TERMS_ONLY', score: 0, evidence: ['technical_terms_only'] };
  }

  const scriptScores = {};
  for (const char of clean) {
    const code = char.charCodeAt(0);
    for (const [lang, [start, end]] of Object.entries(SCRIPT_RANGES)) {
      if (code >= start && code <= end) scriptScores[lang] = (scriptScores[lang] || 0) + 1;
    }
    for (const [script, [start, end]] of Object.entries(NON_INDIAN_SCRIPT_RANGES)) {
      if (code >= start && code <= end) scriptScores[script] = (scriptScores[script] || 0) + 1;
    }
  }

  for (const [lang, score] of Object.entries(scriptScores)) {
    if (['bn', 'gu'].includes(lang) && score >= 2) {
      return { language: lang, confidence: 'unsupported', outcome: 'UNSUPPORTED_LANGUAGE', score, evidence: [`script:${lang}`] };
    }
  }

  const markerScores = {};
  words = clean.toLowerCase().split(/\s+/);
  for (const word of words) {
    for (const [lang, markers] of Object.entries(MARKERS)) {
      if (markers.includes(word)) markerScores[lang] = (markerScores[lang] || 0) + 2;
    }
  }

  let hiScore = 0, mrScore = 0;
  for (const word of clean.toLowerCase().split(/\s+/)) {
    if (HI_DISCRIMINATORS.includes(word)) hiScore++;
    if (MR_DISCRIMINATORS.includes(word)) mrScore++;
  }
  if (hiScore > mrScore && scriptScores.hi) markerScores.hi = (markerScores.hi || 0) + hiScore * 2;
  if (mrScore > hiScore && scriptScores.mr) markerScores.mr = (markerScores.mr || 0) + mrScore * 2;

  const combined = {};
  for (const lang of ['kn', 'hi', 'ta', 'te', 'ml', 'mr', 'en']) {
    combined[lang] = (scriptScores[lang] || 0) + (markerScores[lang] || 0);
  }

  for (const [lang, score] of Object.entries(scriptScores)) {
    if (['bn', 'gu'].includes(lang) && score >= 2) {
      return { language: lang, confidence: 'unsupported', outcome: 'UNSUPPORTED_LANGUAGE', score, evidence: [`script:${lang}`] };
    }
  }

  const sorted = Object.entries(combined).sort((a, b) => b[1] - a[1]);
  const [topLang, topScore] = sorted[0];
  const [, secondScore] = sorted[1] || [null, 0];

  if (topScore === 0) {
    // No supported language matched via script or markers. If non-Indian
    // script characters were detected (e.g., Spanish, Korean), report as
    // unsupported rather than silently falling back to Kannada.
    const nonIndianScore = Object.keys(NON_INDIAN_SCRIPT_RANGES).reduce(
      (sum, s) => sum + (scriptScores[s] || 0), 0
    );
    if (nonIndianScore > 0) {
      return {
        language: null,
        confidence: 'none',
        outcome: 'UNSUPPORTED_LANGUAGE',
        score: nonIndianScore,
        evidence: ['non_indian_script'],
      };
    }
    return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: 0, evidence: [] };
  }

  if (!['kn', 'hi', 'ta', 'te', 'ml', 'mr', 'en'].includes(topLang)) {
    return { language: topLang, confidence: 'unsupported', outcome: 'UNSUPPORTED_LANGUAGE', score: topScore, evidence: [`script:${topLang}`, `chars:${topScore}`] };
  }

  const DEVANAGARI_LANGS = ['hi', 'mr', 'bn', 'gu'];
  if (['hi', 'mr', 'bn', 'gu'].includes(topLang)) {
    const words = clean.toLowerCase().split(/\s+/);
    if (words.length < 4) {
      const wordsList = clean.toLowerCase().split(/\s+/);
      let hasStrongDiscriminator = false;
      if (topLang === 'hi') hasStrongDiscriminator = wordsList.some(w => HI_DISCRIMINATORS.includes(w));
      else if (topLang === 'mr') hasStrongDiscriminator = wordsList.some(w => MR_DISCRIMINATORS.includes(w));
      else if (topLang === 'bn') hasStrongDiscriminator = scriptScores.bn && scriptScores.bn >= 3;
      else if (topLang === 'gu') hasStrongDiscriminator = scriptScores.gu && scriptScores.gu >= 3;
      if (!hasStrongDiscriminator) {
        return { language: null, confidence: 'none', outcome: 'INSUFFICIENT_EVIDENCE', score: topScore, evidence: [`short_phrase_devanagari:${topLang}`, `words:${wordsList.length}`] };
      }
    }
  }

const margin = topScore - secondScore;
  let confidence = 'low';
  if (topScore >= 1 && margin >= 1) confidence = 'high';
  else if (topScore >= 1) confidence = 'medium';
  else confidence = 'low';

  return {
    language: topLang,
    confidence,
    outcome: 'SUPPORTED_' + confidence.toUpperCase(),
    score: topScore,
    evidence: Object.entries(combined).filter(([_, v]) => v > 0).map(([k, v]) => k + ':' + v)
  };
}

// Export all functions
module.exports = {
  detectLanguage,
  detectExplicitRequest,
  isAmbiguous,
  isTechnicalTermsOnly,
  MARKERS,
  HI_DISCRIMINATORS,
  MR_DISCRIMINATORS,
  TECHNICAL_STOPLIST,
  AMBIGUOUS_STOPLIST,
  LANGUAGE_KEYWORDS,
  SPEECH_KEYWORDS,
  SCRIPT_RANGES,
  SUPPORTED_LANGUAGES,
  UNSUPPORTED_SCRIPTS: ['bn', 'gu']
};