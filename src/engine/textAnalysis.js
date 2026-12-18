// Pure JavaScript rule-based text analysis & structured fact extraction (zero external/AI APIs)

export const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'while', 'where',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do',
  'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'about', 'against', 'between',
  'into', 'through', 'during', 'before', 'after', 'above', 'below', 'under', 'over', 'again',
  'further', 'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few', 'more', 'most',
  'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too',
  'very', 'just', 'also', 'as', 'until', 'because', 'since', 'although', 'though', 'however',
  'therefore', 'thus', 'hence', 'moreover', 'furthermore', 'meanwhile', 'instead', 'otherwise',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'theirs', 'he',
  'him', 'his', 'she', 'her', 'hers', 'we', 'us', 'our', 'you', 'your', 'i', 'me', 'my',
  'who', 'whom', 'whose', 'which', 'what', 'whose', 'one', 'two', 'many', 'several',
]);

const LEADING_UNRESOLVED_PRONOUNS =
  /^(It|This|These|Those|They|He|She|Its|Their|His|Her|Such|The latter|The former)\b(?:\s+(?:is|are|was|were|has|have|had|can|could|will|would|may|might|also|often|usually|generally|typically|means|refers|consists|contains|includes|leads|causes|occurs|took|began|became|made|did|does)\b|\s*,)/;

const NON_PERSON_CAPITALIZED = new Set([
  'The', 'A', 'An', 'In', 'On', 'At', 'By', 'For', 'From', 'With', 'During', 'After', 'Before',
  'Between', 'Under', 'Over', 'Through', 'Into', 'Since', 'While', 'When', 'Where', 'Which',
  'What', 'Who', 'How', 'Many', 'Some', 'Most', 'All', 'Each', 'Every', 'Both', 'Several',
  'However', 'Therefore', 'Thus', 'Hence', 'Moreover', 'Furthermore', 'Although', 'Because',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
  'Saturday', 'Sunday', 'Chapter', 'Section', 'Figure', 'Fig', 'Table', 'Page', 'Unit',
  'Part', 'Example', 'Note', 'Summary', 'Introduction', 'Conclusion', 'Appendix', 'World',
  'Earth', 'Sun', 'Moon', 'North', 'South', 'East', 'West', 'Central', 'United', 'National',
  'International', 'History', 'Science', 'Biology', 'Physics', 'Chemistry', 'Mathematics',
  'Economics', 'Geography', 'Computer', 'System', 'Systems', 'Theory', 'Law', 'Laws', 'Act',
  'Treaty', 'War', 'Revolution', 'Empire', 'Kingdom', 'Republic', 'University', 'Institute',
  'DNA', 'RNA', 'ATP', 'CPU', 'RAM', 'HTTP', 'HTML', 'PDF', 'GDP', 'UNESCO', 'NASA', 'WHO',
]);

const ABBREVIATIONS = [
  'Dr.', 'Mr.', 'Mrs.', 'Ms.', 'Prof.', 'Sr.', 'Jr.', 'St.', 'Mt.', 'vs.', 'etc.',
  'e.g.', 'i.e.', 'Fig.', 'No.', 'Vol.', 'Ch.', 'Sec.', 'pp.', 'ca.', 'approx.',
  'U.S.', 'U.K.', 'B.C.', 'A.D.', 'B.C.E.', 'C.E.', 'Jan.', 'Feb.', 'Mar.', 'Apr.',
  'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.', 'Inc.', 'Ltd.', 'Co.', 'Corp.',
];

export function normalizeWhitespace(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

export function normalizeForCompare(text) {
  return normalizeWhitespace(text)
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, '')
    .replace(/[.,;:!?'"`()[\]{}]/g, '')
    .replace(/(\d),(\d)/g, '$1$2')
    .trim();
}

export function tokenizeContent(text) {
  return normalizeForCompare(text)
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

export function jaccardSimilarity(tokensA, tokensB) {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function levenshteinDistance(a, b) {
  const s = (a || '').toLowerCase();
  const t = (b || '').toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * Split page text into clean sentences while protecting abbreviations, initials, and decimals.
 */
export function splitIntoSentences(text) {
  if (!text || !text.trim()) return [];

  let protectedText = text
    .replace(/\r\n/g, '\n')
    .replace(/[•▪◦●►]/g, '. ')
    .replace(/(\d)\.(\d)/g, '$1<DOT>$2')
    .replace(/\b([A-Z])\.(\s*[A-Z]\.)+/g, (m) => m.replace(/\./g, '<DOT>'));

  for (const abbr of ABBREVIATIONS) {
    const escaped = abbr.replace(/\./g, '\\.');
    const regex = new RegExp(`\\b${escaped}`, 'g');
    protectedText = protectedText.replace(regex, abbr.replace(/\./g, '<DOT>'));
  }

  // Split by paragraph breaks first so headings don't bleed into body sentences
  const paragraphs = protectedText
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const sentences = [];

  for (const para of paragraphs) {
    // Strip leading list markers like "1. " or "(a) "
    const cleanedPara = para.replace(/^(?:\d+[.)]|\([a-zA-Z0-9]+\))\s+/, '');
    const rawParts = cleanedPara.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);

    for (const part of rawParts) {
      const restored = part.replace(/<DOT>/g, '.').replace(/\s+/g, ' ').trim();
      if (restored) {
        sentences.push(restored);
      }
    }
  }

  return sentences;
}

/**
 * Strict quality gate: returns true only for self-contained, grammatical, informative sentences.
 */
export function isQualitySentence(sentence) {
  if (!sentence || typeof sentence !== 'string') return false;
  const s = sentence.trim();

  // Length bounds
  if (s.length < 24 || s.length > 360) return false;
  const words = s.split(/\s+/);
  if (words.length < 5 || words.length > 56) return false;

  // Must start with capital letter or digit/quote and end with period
  if (!/^[A-Z0-9"']/.test(s)) return false;
  if (!/[.]$/.test(s)) return false; // Exclude questions (?) and exclamations

  // Reject table-of-contents, dot leaders, URLs, emails, citations
  if (/\.{3,}|_{3,}|https?:\/\/|www\.|@/i.test(s)) return false;
  if (/^(?:see|refer to|note that|click|table|figure|fig\.|chapter|section|appendix|exercise|question)\b/i.test(s)) {
    return false;
  }

  // Reject unbalanced parentheses or quotes
  const openParens = (s.match(/\(/g) || []).length;
  const closeParens = (s.match(/\)/g) || []).length;
  if (openParens !== closeParens) return false;

  // Reject excessive numbers/symbols (likely tables or equations)
  const alphaCount = (s.match(/[a-zA-Z]/g) || []).length;
  if (alphaCount / s.length < 0.55) return false;

  // Reject unresolved leading pronouns without context
  if (LEADING_UNRESOLVED_PRONOUNS.test(s)) return false;

  // Reject leading conjunction fragments
  if (/^(And|But|Or|So|Yet|Nor|For example|For instance)\b/.test(s)) return false;

  // Must contain at least one common finite/relational verb indicator
  const hasVerb =
    /\b(is|are|was|were|be|has|have|had|can|could|will|would|may|might|must|does|do|did|means|refers|defines|defined|called|known|named|located|situated|found|discovered|invented|developed|created|founded|established|written|authored|formulated|proposed|led|caused|causes|produces|results|consists|contains|comprises|includes|measures|equals|represents|converts|transfers|regulates|controls|provides|protects|absorbs|stores|generates|enables|allows|requires|uses|used|born|died|occurred|happened|started|began|ended|signed|adopted|published)\b/i.test(
      s
    ) || /\b[a-z]{3,}(?:ed|es|s)\b/.test(s);

  return hasVerb;
}

function cleanPhrase(phrase) {
  return normalizeWhitespace(phrase)
    .replace(/^[,;:\-–—]+|[,;:\-–—.]+$/g, '')
    .trim();
}

function isCleanTerm(term) {
  if (!term) return false;
  const t = cleanPhrase(term);
  const words = t.split(/\s+/);
  if (words.length < 1 || words.length > 6) return false;
  if (t.length < 2 || t.length > 65) return false;
  if (/^(it|this|that|these|those|they|there|here|one|some|many|most|all|which|what|who|something|anything)$/i.test(t)) {
    return false;
  }
  if (/^(the|a|an)\s+(following|above|below|same|other|next|previous|first|second|main|only)$/i.test(t)) {
    return false;
  }
  // Must contain at least 2 letters
  if ((t.match(/[a-zA-Z]/g) || []).length < 2) return false;
  return true;
}

function isCleanPredicate(pred) {
  if (!pred) return false;
  const p = cleanPhrase(pred);
  const words = p.split(/\s+/);
  if (words.length < 3 || words.length > 30) return false;
  if (p.length < 12 || p.length > 200) return false;
  return true;
}

function stripLeadingArticle(str) {
  return str.replace(/^(?:The|A|An|the|a|an)\s+/, '').trim();
}

function isLikelyPersonName(name) {
  if (!name) return false;
  const cleaned = cleanPhrase(name).replace(/^(?:Dr\.|Prof\.|Sir|Saint|President|King|Queen|Emperor|General|Lord)\s+/i, '');
  const parts = cleaned.split(/\s+/);
  if (parts.length < 2 || parts.length > 4) return false;
  for (const part of parts) {
    if (NON_PERSON_CAPITALIZED.has(part)) return false;
    // Allow initials like "A." or "J.R." or normal capitalized surname/given name
    if (!/^[A-Z][a-zA-Z.'’-]{0,20}$/.test(part) && !/^(?:de|la|van|von|al|bin|ibn|da)$/i.test(part)) {
      return false;
    }
  }
  return true;
}

function isLikelyPlaceName(place) {
  if (!place) return false;
  const p = cleanPhrase(place);
  const words = p.split(/\s+/);
  if (words.length < 1 || words.length > 5) return false;
  if (p.length < 3 || p.length > 55) return false;
  if (/^(?:the|a|an)\s+/i.test(p)) {
    const rest = stripLeadingArticle(p);
    return /^[A-Z]/.test(rest) && !NON_PERSON_CAPITALIZED.has(rest.split(/\s+/)[0]);
  }
  return /^[A-Z]/.test(p) && !/^(January|February|March|April|May|June|July|August|September|October|November|December|Table|Figure|Chapter|Section)\b/.test(p);
}

/**
 * Extract structured knowledge facts and typed entity pools from extracted PDF pages.
 */
export function extractKnowledgeBase(pages) {
  const sentences = [];
  const rawSentencesByPage = [];

  for (const page of pages || []) {
    const pageNum = page.pageNumber || 1;
    const split = splitIntoSentences(page.text || '');
    for (let i = 0; i < split.length; i++) {
      const text = split[i];
      rawSentencesByPage.push({ text, pageNumber: pageNum, index: i });
      if (isQualitySentence(text)) {
        sentences.push({
          id: `p${pageNum}_s${i}`,
          text,
          pageNumber: pageNum,
          wordCount: text.split(/\s+/).length,
          tokens: tokenizeContent(text),
        });
      }
    }
  }

  // Term frequency map across the document to identify prominent concepts
  const termCounts = new Map();
  for (const s of sentences) {
    const unique = new Set(s.tokens);
    for (const t of unique) {
      termCounts.set(t, (termCounts.get(t) || 0) + 1);
    }
  }

  const facts = {
    definitions: [],
    dates: [],
    people: [],
    places: [],
    functions: [],
    quantities: [],
    salientSentences: [],
  };

  const pools = {
    terms: new Map(), // normalized -> canonical string
    definitions: new Map(),
    dates: new Map(),
    years: new Map(),
    people: new Map(),
    places: new Map(),
    numbers: new Map(),
    functions: new Map(),
  };

  const addToPool = (poolName, value) => {
    const v = cleanPhrase(value);
    if (!v || v.length < 2) return;
    const key = normalizeForCompare(v);
    if (!key) return;
    if (!pools[poolName].has(key)) {
      pools[poolName].set(key, v);
    }
  };

  for (const sentObj of sentences) {
    const s = sentObj.text;
    const page = sentObj.pageNumber;
    let matchedStructured = false;

    // 1. DEFINITION EXTRACTOR
    // Pattern A: "<Term> is/are defined as / refers to / means <Definition>."
    let match = s.match(
      /^([A-Z][A-Za-z0-9\s\-/'()]{1,60}?)\s+(?:is defined as|are defined as|refers to|means|denotes)\s+([^.]{12,210})\.$/
    );
    if (match) {
      const term = cleanPhrase(match[1].replace(/\s*\([^)]*\)\s*/g, ' ').trim());
      const def = cleanPhrase(match[2]);
      if (isCleanTerm(term) && isCleanPredicate(def)) {
        facts.definitions.push({
          type: 'definition',
          term: stripLeadingArticle(term),
          fullTerm: term,
          definition: def,
          sentence: s,
          pageNumber: page,
          tokens: sentObj.tokens,
        });
        addToPool('terms', stripLeadingArticle(term));
        addToPool('definitions', def);
        matchedStructured = true;
      }
    }

    // Pattern B: "<Term> is/are a/an/the <Class/Definition>." or plural "<Term> are <noun phrase> (that|which|responsible for...)"
    if (!matchedStructured) {
      match =
        s.match(
          /^([A-Z][A-Za-z0-9\s\-/'()]{1,55}?)\s+(is|are)\s+((?:a|an|the)\s+[^.]{14,195})\.$/
        ) ||
        s.match(
          /^([A-Z][A-Za-z0-9\s\-/'()]{1,55}?)\s+(are)\s+([a-z][^.]{8,80}?\b(?:that|which|who|responsible for|used for|used to|capable of|composed of)\b[^.]{6,120})\.$/
        );
      if (match) {
        const rawTerm = cleanPhrase(match[1].replace(/\s*\([^)]*\)\s*/g, ' ').trim());
        const copula = match[2];
        const def = cleanPhrase(match[3]);
        const cleanT = stripLeadingArticle(rawTerm);
        // Avoid "The capital of France is the city of Paris" or "The main goal is..."
        if (
          isCleanTerm(cleanT) &&
          isCleanPredicate(def) &&
          !/^(capital|author|founder|president|prime minister|function|purpose|role|cause|reason|result|number|amount|total|percentage|rate|date|year|first|largest|smallest|main|primary|major|key)\b/i.test(
            cleanT
          ) &&
          !/\bof\s+[A-Z]/.test(cleanT)
        ) {
          facts.definitions.push({
            type: 'definition',
            term: cleanT,
            fullTerm: rawTerm,
            copula,
            definition: def,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('terms', cleanT);
          addToPool('definitions', def);
          matchedStructured = true;
        }
      }
    }

    // Pattern C: "<Definition> is called / is known as / is termed <Term>."
    if (!matchedStructured) {
      match = s.match(
        /^([^.]{15,180}?)\s+(?:is called|are called|is known as|are known as|is termed)\s+(?:a|an|the)?\s*([A-Za-z0-9\s\-/']{2,55})\.$/
      );
      if (match) {
        const def = cleanPhrase(match[1]);
        const term = cleanPhrase(match[2]);
        if (isCleanTerm(term) && isCleanPredicate(def)) {
          facts.definitions.push({
            type: 'definition',
            term,
            fullTerm: term,
            definition: def,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('terms', term);
          addToPool('definitions', def);
          matchedStructured = true;
        }
      }
    }

    // 2. DATE & CHRONOLOGY EXTRACTOR
    const dateRegex =
      /\b(?:on|in|during|since|by|around|until)\s+((?:\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{3,4})|(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{3,4})|(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4})|(?:\d{4}(?:\s*(?:BCE|CE|BC|AD))?)|(?:\d{1,2}(?:st|nd|rd|th)\s+century(?:\s*(?:BCE|CE|BC|AD))?))\b/i;
    const dateMatch = s.match(dateRegex);
    if (dateMatch) {
      const datePhrase = cleanPhrase(dateMatch[1]);
      const fullPrepositionPhrase = dateMatch[0];
      const yearOnlyMatch = datePhrase.match(/\b(\d{4})\b/);
      const isYear = /^\d{4}$/.test(datePhrase);

      // Extract event clause by removing the date prepositional phrase
      let eventClause = cleanPhrase(s.replace(fullPrepositionPhrase, '').replace(/\s+,/g, ','));
      eventClause = eventClause.replace(/\.$/, '').trim();

      if (eventClause.split(/\s+/).length >= 4 && !/^(In|On|During)\s+\d/.test(eventClause)) {
        facts.dates.push({
          type: 'date',
          datePhrase,
          yearNumeric: yearOnlyMatch ? parseInt(yearOnlyMatch[1], 10) : null,
          isYear,
          prepositionPhrase: fullPrepositionPhrase,
          eventClause,
          sentence: s,
          pageNumber: page,
          tokens: sentObj.tokens,
        });
        addToPool('dates', datePhrase);
        if (yearOnlyMatch) {
          addToPool('years', yearOnlyMatch[1]);
        }
      }
    }

    // 3. PERSON & ATTRIBUTION EXTRACTOR
    // Active: "<Person> discovered/invented/... <Object>."
    const activeVerbList =
      'discovered|invented|developed|formulated|proposed|founded|established|wrote|authored|composed|painted|designed|created|coined|led|proved|demonstrated|built|introduced|pioneered';
    const activePersonRe = new RegExp(
      `^((?:(?:Dr\\.|Prof\\.|Sir|President|King|Queen)\\s+)?[A-Z][a-zA-Z.'’-]+(?:\\s+[A-Z][a-zA-Z.'’-]+){1,3})\\s+(${activeVerbList})\\s+([^.]{4,140})\\.$`
    );
    let pMatch = s.match(activePersonRe);
    if (pMatch && isLikelyPersonName(pMatch[1])) {
      const person = cleanPhrase(pMatch[1]);
      const verb = pMatch[2].toLowerCase();
      let objectClause = cleanPhrase(pMatch[3]);
      facts.people.push({
        type: 'person',
        person,
        verb,
        objectClause,
        pattern: 'active',
        sentence: s,
        pageNumber: page,
        tokens: sentObj.tokens,
      });
      addToPool('people', person);
    } else {
      // Passive: "<Subject> was/were discovered/... by <Person>."
      const passivePersonRe = new RegExp(
        `^([^.]{5,140}?)\\s+(was|were)\\s+(${activeVerbList})\\s+by\\s+((?:(?:Dr\\.|Prof\\.|Sir|President|King|Queen)\\s+)?[A-Z][a-zA-Z.'’-]+(?:\\s+[A-Z][a-zA-Z.'’-]+){1,3})(?:\\s+(?:in|on|during|at)\\s+[^.]{3,50})?\\.$`
      );
      pMatch = s.match(passivePersonRe);
      if (pMatch && isLikelyPersonName(pMatch[4])) {
        const subject = cleanPhrase(pMatch[1]);
        const aux = pMatch[2].toLowerCase();
        const verb = pMatch[3].toLowerCase();
        const person = cleanPhrase(pMatch[4]);
        facts.people.push({
          type: 'person',
          person,
          verb,
          aux,
          subject,
          pattern: 'passive',
          sentence: s,
          pageNumber: page,
          tokens: sentObj.tokens,
        });
        addToPool('people', person);
      } else {
        // Role: "The <role> of <entity> is/was <Person>."
        const roleRe =
          /^The\s+(first\s+|last\s+)?(president|prime minister|founder|author|creator|inventor|discoverer|leader|king|queen|emperor|director|chief|father|mother)\s+of\s+([^.]{3,60}?)\s+(is|was)\s+((?:(?:Dr\.|Prof\.|Sir)\s+)?[A-Z][a-zA-Z.'’-]+(?:\s+[A-Z][a-zA-Z.'’-]+){1,3})\.$/;
        pMatch = s.match(roleRe);
        if (pMatch && isLikelyPersonName(pMatch[5])) {
          const rolePrefix = `${pMatch[1] || ''}${pMatch[2]}`.trim();
          const entity = cleanPhrase(pMatch[3]);
          const aux = pMatch[4].toLowerCase();
          const person = cleanPhrase(pMatch[5]);
          facts.people.push({
            type: 'person',
            person,
            role: rolePrefix,
            entity,
            aux,
            pattern: 'role',
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('people', person);
        }
      }
    }

    // 4. PLACE & LOCATION EXTRACTOR
    const locMatch =
      s.match(
        /^([^.]{4,95}?)\s+(is|are|was|were)\s+(located in|situated in|headquartered in|found in|based in)\s+((?:the\s+)?[A-Z][A-Za-z.'’-]+(?:\s+(?:of|the|[A-Z][A-Za-z.'’-]+)){0,4})(?:\s+(?:and|which|that|where)\b|,|\.|;|$)/
      ) ||
      s.match(
        /^The capital of\s+([A-Z][A-Za-z\s\-']{2,45}?)\s+(is|was)\s+([A-Z][A-Za-z\s\-']{2,40}?)\./
      );
    if (locMatch) {
      if (s.startsWith('The capital of')) {
        const country = cleanPhrase(locMatch[1]);
        const aux = locMatch[2];
        const capital = cleanPhrase(locMatch[3]);
        if (isLikelyPlaceName(capital)) {
          facts.places.push({
            type: 'place',
            subject: `the capital of ${country}`,
            aux,
            relation: 'is',
            place: capital,
            isCapital: true,
            country,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('places', capital);
        }
      } else {
        const subject = cleanPhrase(locMatch[1]);
        const aux = locMatch[2];
        const relation = locMatch[3];
        const place = cleanPhrase(locMatch[4]);
        if (isLikelyPlaceName(place) && isCleanTerm(stripLeadingArticle(subject))) {
          facts.places.push({
            type: 'place',
            subject,
            aux,
            relation,
            place,
            isCapital: false,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('places', place);
        }
      }
    }

    // 5. FUNCTION / PURPOSE / CAUSE-EFFECT EXTRACTOR
    const funcMatch =
      s.match(
        /^The\s+(?:main|primary|key|major|chief|essential)?\s*(function|purpose|role)\s+of\s+(?:the\s+)?([^.]{3,70}?)\s+is\s+(?:to\s+)?([^.]{8,160})\.$/i
      ) ||
      s.match(
        /^([A-Z][A-Za-z0-9\s\-/]{2,55}?)\s+(?:is|are)\s+(?:responsible for|used to|used for)\s+([^.]{8,150})\.$/
      );
    if (funcMatch) {
      if (funcMatch.length === 4) {
        const kind = funcMatch[1].toLowerCase();
        const subject = cleanPhrase(funcMatch[2]);
        const purpose = cleanPhrase(funcMatch[3]);
        if (isCleanTerm(subject) && isCleanPredicate(purpose)) {
          facts.functions.push({
            type: 'function',
            kind,
            subject,
            purpose,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('functions', purpose);
        }
      } else {
        const subject = cleanPhrase(funcMatch[1]);
        const purpose = cleanPhrase(funcMatch[2]);
        if (isCleanTerm(stripLeadingArticle(subject)) && isCleanPredicate(purpose)) {
          facts.functions.push({
            type: 'function',
            kind: 'function',
            subject: stripLeadingArticle(subject),
            purpose,
            sentence: s,
            pageNumber: page,
            tokens: sentObj.tokens,
          });
          addToPool('functions', purpose);
        }
      }
    }

    // 6. QUANTITY / MEASUREMENT EXTRACTOR
    const qtyMatch = s.match(
      /^([^.]{4,90}?)\s+(consists of|contains|comprises|has|have|includes|equals|lasts|accounts for|makes up)\s+(?:about|approximately|nearly|over|around)?\s*(\d+(?:[.,]\d+)?(?:\s*(?:%|percent|degrees?\s*[CF]?|°[CF]?|km|m|cm|mm|kg|g|mg|ml|L|hours?|days?|months?|years?|centuries|bones|chromosomes|pairs|chambers|planets|states|articles|amendments|bits|bytes|volts|watts|hertz|Hz|m\/s²?|km\/h))?)\b([^.]{0,70})\.$/i
    );
    if (qtyMatch) {
      const subject = cleanPhrase(qtyMatch[1]);
      const verb = qtyMatch[2].toLowerCase();
      const rawNumber = cleanPhrase(qtyMatch[3]);
      const trailing = cleanPhrase(qtyMatch[4]);
      const numVal = parseFloat(rawNumber.replace(/,/g, ''));
      if (!Number.isNaN(numVal) && isCleanTerm(stripLeadingArticle(subject))) {
        facts.quantities.push({
          type: 'quantity',
          subject,
          verb,
          rawNumber,
          numVal,
          trailing,
          sentence: s,
          pageNumber: page,
          tokens: sentObj.tokens,
        });
        addToPool('numbers', rawNumber);
      }
    }

    // Score sentence salience for Fill-in-the-blank & True/False
    const rarityScore = sentObj.tokens.reduce(
      (sum, t) => sum + (termCounts.get(t) >= 2 ? 1.5 : 0.7),
      0
    );
    const hasEntity =
      /[A-Z][a-z]{2,}/.test(s.slice(1)) || /\b\d+\b/.test(s) || matchedStructured;

    if (hasEntity || rarityScore >= 5) {
      facts.salientSentences.push({
        ...sentObj,
        salienceScore:
          rarityScore +
          (matchedStructured ? 4 : 0) +
          (/\b\d{4}\b/.test(s) ? 2 : 0) +
          (sentObj.wordCount >= 10 && sentObj.wordCount <= 28 ? 2 : 0),
      });
    }
  }

  facts.salientSentences.sort((a, b) => b.salienceScore - a.salienceScore);

  return {
    sentences,
    rawSentenceCount: rawSentencesByPage.length,
    qualitySentenceCount: sentences.length,
    facts,
    pools: {
      terms: Array.from(pools.terms.values()),
      definitions: Array.from(pools.definitions.values()),
      dates: Array.from(pools.dates.values()),
      years: Array.from(pools.years.values()),
      people: Array.from(pools.people.values()),
      places: Array.from(pools.places.values()),
      numbers: Array.from(pools.numbers.values()),
      functions: Array.from(pools.functions.values()),
    },
    stats: {
      qualitySentences: sentences.length,
      definitionsCount: facts.definitions.length,
      datesCount: facts.dates.length,
      peopleCount: facts.people.length,
      placesCount: facts.places.length,
      functionsCount: facts.functions.length,
      quantitiesCount: facts.quantities.length,
    },
  };
}
