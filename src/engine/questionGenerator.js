import {
  extractKnowledgeBase,
  jaccardSimilarity,
  normalizeForCompare,
  tokenizeContent,
} from './textAnalysis.js';

const IRREGULAR_PAST_TO_BASE = {
  began: 'begin',
  became: 'become',
  broke: 'break',
  brought: 'bring',
  built: 'build',
  came: 'come',
  chose: 'choose',
  did: 'do',
  drew: 'draw',
  fell: 'fall',
  felt: 'feel',
  fought: 'fight',
  found: 'find',
  flew: 'fly',
  gave: 'give',
  went: 'go',
  grew: 'grow',
  had: 'have',
  heard: 'hear',
  held: 'hold',
  kept: 'keep',
  knew: 'know',
  led: 'lead',
  left: 'leave',
  lost: 'lose',
  made: 'make',
  met: 'meet',
  paid: 'pay',
  put: 'put',
  ran: 'run',
  rose: 'rise',
  said: 'say',
  saw: 'see',
  sold: 'sell',
  sent: 'send',
  set: 'set',
  shot: 'shoot',
  showed: 'show',
  sang: 'sing',
  sat: 'sit',
  slept: 'sleep',
  spoke: 'speak',
  spent: 'spend',
  stood: 'stand',
  struck: 'strike',
  took: 'take',
  taught: 'teach',
  told: 'tell',
  thought: 'think',
  understood: 'understand',
  won: 'win',
  wrote: 'write',
};

const SILENT_E_PAST_TO_BASE = {
  achieved: 'achieve',
  acquired: 'acquire',
  analyzed: 'analyze',
  announced: 'announce',
  argued: 'argue',
  arrived: 'arrive',
  based: 'base',
  believed: 'believe',
  caused: 'cause',
  celebrated: 'celebrate',
  changed: 'change',
  closed: 'close',
  combined: 'combine',
  compared: 'compare',
  completed: 'complete',
  composed: 'compose',
  continued: 'continue',
  created: 'create',
  decided: 'decide',
  declared: 'declare',
  decreased: 'decrease',
  defined: 'define',
  demonstrated: 'demonstrate',
  described: 'describe',
  determined: 'determine',
  died: 'die',
  divided: 'divide',
  eliminated: 'eliminate',
  enabled: 'enable',
  encouraged: 'encourage',
  escaped: 'escape',
  examined: 'examine',
  explored: 'explore',
  faced: 'face',
  forced: 'force',
  formulated: 'formulate',
  generated: 'generate',
  improved: 'improve',
  included: 'include',
  increased: 'increase',
  influenced: 'influence',
  inspired: 'inspire',
  introduced: 'introduce',
  invaded: 'invade',
  involved: 'involve',
  issued: 'issue',
  lived: 'live',
  located: 'locate',
  moved: 'move',
  named: 'name',
  observed: 'observe',
  organized: 'organize',
  pioneered: 'pioneer',
  placed: 'place',
  produced: 'produce',
  proposed: 'propose',
  proved: 'prove',
  provided: 'provide',
  ratified: 'ratify',
  realized: 'realize',
  received: 'receive',
  recognized: 'recognize',
  reduced: 'reduce',
  released: 'release',
  replaced: 'replace',
  required: 'require',
  reshaped: 'reshape',
  resolved: 'resolve',
  ruled: 'rule',
  saved: 'save',
  served: 'serve',
  shaped: 'shape',
  shared: 'share',
  solved: 'solve',
  stated: 'state',
  stored: 'store',
  survived: 'survive',
  united: 'unite',
  used: 'use',
  utilized: 'utilize',
  voted: 'vote',
};

function pastToBaseVerb(verb) {
  const v = verb.toLowerCase();
  if (IRREGULAR_PAST_TO_BASE[v]) return IRREGULAR_PAST_TO_BASE[v];
  if (SILENT_E_PAST_TO_BASE[v]) return SILENT_E_PAST_TO_BASE[v];
  if (v.endsWith('ied') && v.length > 4) return v.slice(0, -3) + 'y';
  // Double consonant like stopped -> stop, occurred -> occur
  if (/([bcdfghjklmnpqrstvwxyz])\1ed$/.test(v) && v.length > 5) {
    return v.slice(0, -3);
  }
  if (v.endsWith('ed') && v.length > 4) {
    return v.slice(0, -2);
  }
  return v;
}

function createRng(seed = Date.now()) {
  let state = (Number(seed) || 123456789) >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffleWithRng(items, rng) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function lowerFirstIfNotProper(str) {
  if (!str) return '';
  const words = str.split(/\s+/);
  const first = words[0];
  // Keep acronyms (DNA, NASA) or proper names capitalized
  if (/^[A-Z]{2,}$/.test(first)) return str;
  if (/^(The|A|An)\s+/.test(str)) {
    return str.charAt(0).toLowerCase() + str.slice(1);
  }
  return str;
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function trimTrailingPeriod(str) {
  return (str || '').replace(/\.+$/, '').trim();
}

/**
 * Pick 3 high-quality distractors from the PDF entity pool, avoiding duplicates and substring giveaways.
 */
function pickPoolDistractors(correct, pool, rng, count = 3, extraFilter = null) {
  const correctNorm = normalizeForCompare(correct);
  const correctTokens = tokenizeContent(correct);

  const candidates = [];
  for (const item of pool) {
    const itemNorm = normalizeForCompare(item);
    if (!itemNorm || itemNorm === correctNorm) continue;
    if (itemNorm.includes(correctNorm) || correctNorm.includes(itemNorm)) continue;
    if (extraFilter && !extraFilter(item)) continue;

    // Avoid near-identical wording
    const sim = jaccardSimilarity(correctTokens, tokenizeContent(item));
    if (sim > 0.72) continue;

    candidates.push({ value: item, norm: itemNorm });
  }

  // Deduplicate candidates
  const unique = [];
  const seen = new Set();
  for (const c of shuffleWithRng(candidates, rng)) {
    if (!seen.has(c.norm)) {
      seen.add(c.norm);
      unique.push(c.value);
    }
    if (unique.length >= count) break;
  }

  return unique;
}

/**
 * Generate plausible nearby year/number distractors ONLY when the PDF lacks 3 distinct dates/numbers.
 */
function generateNumericDistractors(correctRaw, pool, rng, count = 3) {
  const fromPool = pickPoolDistractors(correctRaw, pool, rng, count, (item) => {
    // Match format: 4-digit year vs percentage vs decimal/unit
    if (/^\d{4}$/.test(correctRaw)) return /^\d{4}$/.test(item);
    if (/%|percent/i.test(correctRaw)) return /%|percent/i.test(item);
    return true;
  });

  if (fromPool.length >= count) return fromPool.slice(0, count);

  const distractors = [...fromPool];
  const seen = new Set([normalizeForCompare(correctRaw), ...distractors.map(normalizeForCompare)]);

  // Year fallback: realistic nearby historical years (never future nonsensical dates beyond reasonable offset)
  if (/^\d{4}$/.test(correctRaw)) {
    const year = parseInt(correctRaw, 10);
    const offsets = shuffleWithRng([-12, -7, -4, -2, 3, 5, 8, 11, -15, 14, -20, 18], rng);
    for (const off of offsets) {
      const candidateYear = year + off;
      if (candidateYear >= 100 && candidateYear <= new Date().getFullYear() + 5) {
        const str = String(candidateYear);
        if (!seen.has(str)) {
          seen.add(str);
          distractors.push(str);
        }
      }
      if (distractors.length >= count) break;
    }
    return distractors;
  }

  // Numeric/percentage fallback
  const numMatch = correctRaw.match(/^(\d+(?:[.,]\d+)?)(.*)$/);
  if (numMatch) {
    const baseNum = parseFloat(numMatch[1].replace(/,/g, ''));
    const unit = numMatch[2] || '';
    const isPct = /%|percent/i.test(unit);
    const isInt = !numMatch[1].includes('.');
    const factors = shuffleWithRng([0.5, 0.75, 0.85, 1.15, 1.25, 1.5, 2], rng);

    for (const factor of factors) {
      let val = baseNum * factor;
      if (isInt) val = Math.round(val);
      else val = Number(val.toFixed(1));
      if (val <= 0) continue;
      if (isPct && val > 100) continue;
      if (val === baseNum) continue;

      const formatted = `${val}${unit}`;
      const norm = normalizeForCompare(formatted);
      if (!seen.has(norm)) {
        seen.add(norm);
        distractors.push(formatted);
      }
      if (distractors.length >= count) break;
    }
  }

  return distractors;
}

function buildWhenQuestion(dateFact) {
  let clause = dateFact.eventClause;

  // If a compound clause has a second finite past verb ("and reshaped...", "and came into effect..."),
  // trim cleanly to the primary dated clause to prevent tense mismatch
  const compoundSplit = clause.match(
    /^(.{12,}?)\s+and\s+(?:[a-z]+ed|came|went|became|took|made|led|had|was|were)\b/i
  );
  if (compoundSplit) {
    clause = compoundSplit[1].trim();
  }

  // Passive voice: "<Subject> was/were <rest>"
  const passiveMatch = clause.match(/^([^,]{3,90}?)\s+(was|were)\s+(.+)$/i);
  if (passiveMatch) {
    const subj = lowerFirstIfNotProper(passiveMatch[1].trim());
    const aux = passiveMatch[2].toLowerCase();
    const rest = passiveMatch[3].trim();
    return `When ${aux} ${subj} ${rest}?`;
  }

  // Active simple past: "<Subject> <pastVerb> [rest]"
  const activeMatch = clause.match(/^([^,]{3,75}?)\s+([a-z]{3,18})(?:\s+(.+))?$/);
  if (activeMatch) {
    const subj = lowerFirstIfNotProper(activeMatch[1].trim());
    const verb = activeMatch[2];
    const rest = activeMatch[3] ? activeMatch[3].trim() : '';
    const isLikelyPast =
      Boolean(IRREGULAR_PAST_TO_BASE[verb.toLowerCase()]) || /ed$/.test(verb.toLowerCase());
    if (isLikelyPast) {
      const baseVerb = pastToBaseVerb(verb);
      return rest ? `When did ${subj} ${baseVerb} ${rest}?` : `When did ${subj} ${baseVerb}?`;
    }
  }

  return `According to the document, when did the following occur: "${clause}"?`;
}

function buildWhereQuestion(placeFact) {
  if (placeFact.isCapital) {
    return `What is the capital of ${placeFact.country}?`;
  }
  const cleanRel = placeFact.relation.replace(/\s+in$/i, '').trim();
  const subj = lowerFirstIfNotProper(placeFact.subject);
  return `Where ${placeFact.aux} ${subj} ${cleanRel}?`;
}

function buildPersonQuestion(personFact) {
  if (personFact.pattern === 'active') {
    return `Who ${personFact.verb} ${trimTrailingPeriod(personFact.objectClause)}?`;
  }
  if (personFact.pattern === 'passive') {
    const subj = lowerFirstIfNotProper(personFact.subject);
    return `Who ${personFact.verb} ${subj}?`;
  }
  return `Who ${personFact.aux} the ${personFact.role} of ${personFact.entity}?`;
}

function buildFunctionQuestion(funcFact) {
  const subj = lowerFirstIfNotProper(funcFact.subject);
  return `What is the primary ${funcFact.kind} of ${subj}?`;
}

function buildQuantityQuestion(qtyFact) {
  const subj = lowerFirstIfNotProper(qtyFact.subject);
  const unitMatch = qtyFact.rawNumber.match(/^\d+(?:[.,]\d+)?\s*(.+)$/);
  const unit = unitMatch ? unitMatch[1].trim() : '';

  if (/%|percent/i.test(qtyFact.rawNumber)) {
    return `What percentage ${qtyFact.verb === 'accounts for' ? 'does ' + subj + ' account for' : 'is associated with ' + subj}${qtyFact.trailing ? ' ' + qtyFact.trailing : ''}?`;
  }

  if (unit && !/^[CF]$/.test(unit)) {
    const aux = qtyFact.verb === 'have' ? 'do' : 'does';
    const baseVerb = qtyFact.verb === 'has' ? 'have' : qtyFact.verb;
    if (['has', 'have', 'contains', 'consists of', 'comprises', 'includes'].includes(qtyFact.verb)) {
      return `How many ${unit} ${aux} ${subj} ${baseVerb === 'consists of' ? 'consist of' : baseVerb === 'contains' ? 'contain' : baseVerb === 'comprises' ? 'comprise' : baseVerb === 'includes' ? 'include' : 'have'}${qtyFact.trailing ? ' ' + qtyFact.trailing : ''}?`;
    }
  }

  return `According to the text, what value/quantity ${qtyFact.verb} ${subj}${qtyFact.trailing ? ' ' + qtyFact.trailing : ''}?`;
}

/**
 * Create a semantic False statement by replacing a verified fact element with a plausible alternative.
 */
function createFalseStatement(fact, pools, rng) {
  const s = fact.sentence;

  if (fact.type === 'date') {
    const alts = generateNumericDistractors(
      fact.isYear ? String(fact.yearNumeric) : fact.datePhrase,
      fact.isYear ? pools.years : pools.dates,
      rng,
      3
    );
    if (alts.length > 0) {
      const target = fact.isYear ? String(fact.yearNumeric) : fact.datePhrase;
      const mutated = s.replace(target, alts[0]);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. According to the PDF (Page ${fact.pageNumber}), the correct statement is: "${s}"`,
        };
      }
    }
  }

  if (fact.type === 'person') {
    const alts = pickPoolDistractors(fact.person, pools.people, rng, 3);
    if (alts.length > 0) {
      const mutated = s.replace(fact.person, alts[0]);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. The text states ${fact.person}, not ${alts[0]}. Source (Page ${fact.pageNumber}): "${s}"`,
        };
      }
    }
  }

  if (fact.type === 'place') {
    const alts = pickPoolDistractors(fact.place, pools.places, rng, 3);
    if (alts.length > 0) {
      const mutated = s.replace(fact.place, alts[0]);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. The text identifies ${fact.place}, not ${alts[0]}. Source (Page ${fact.pageNumber}): "${s}"`,
        };
      }
    }
  }

  if (fact.type === 'quantity') {
    const alts = generateNumericDistractors(fact.rawNumber, pools.numbers, rng, 3);
    if (alts.length > 0) {
      const mutated = s.replace(fact.rawNumber, alts[0]);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. The correct value in the PDF is ${fact.rawNumber}, not ${alts[0]}. Source (Page ${fact.pageNumber}): "${s}"`,
        };
      }
    }
  }

  if (fact.type === 'definition') {
    const alts = pickPoolDistractors(fact.term, pools.terms, rng, 3);
    if (alts.length > 0 && s.startsWith(fact.fullTerm)) {
      const mutated = alts[0] + s.slice(fact.fullTerm.length);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. This describes ${fact.term}, not ${alts[0]}. Source (Page ${fact.pageNumber}): "${s}"`,
        };
      }
    }
  }

  // Qualifier antonym swap (controlled, grammatically safe)
  const antonymPairs = [
    [/\bincreases\b/, 'decreases'],
    [/\bdecreases\b/, 'increases'],
    [/\blargest\b/, 'smallest'],
    [/\bsmallest\b/, 'largest'],
    [/\bhighest\b/, 'lowest'],
    [/\blowest\b/, 'highest'],
    [/\balways\b/, 'never'],
    [/\bnever\b/, 'always'],
    [/\bfirst\b/, 'last'],
    [/\bprimary\b/, 'secondary'],
    [/\bbefore\b/, 'after'],
    [/\bafter\b/, 'before'],
    [/\bmajor\b/, 'minor'],
    [/\binternal\b/, 'external'],
    [/\bexternal\b/, 'internal'],
  ];

  for (const [regex, replacement] of antonymPairs) {
    if (regex.test(s)) {
      const mutated = s.replace(regex, replacement);
      if (mutated !== s) {
        return {
          statement: mutated,
          explanation: `False. According to the PDF (Page ${fact.pageNumber}): "${s}"`,
        };
      }
    }
  }

  return null;
}

/**
 * Score difficulty ('easy', 'medium', 'hard') based on linguistic and conceptual complexity.
 */
function estimateDifficulty(type, sourceSentence, targetAnswer) {
  const words = (sourceSentence || '').split(/\s+/).length;
  const ansWords = (targetAnswer || '').split(/\s+/).length;

  let score = 0;
  if (words >= 22) score += 2;
  else if (words >= 14) score += 1;

  if (ansWords >= 4) score += 2;
  else if (ansWords >= 2) score += 1;

  if (type === 'direct' || type === 'match') score += 2;
  else if (type === 'fill_blank') score += 1;
  else if (type === 'true_false') score += 0;

  if (score <= 1) return 'easy';
  if (score <= 3) return 'medium';
  return 'hard';
}

/**
 * Generate a complete quiz from extracted PDF pages using pure rule-based NLP.
 */
export function generateQuizFromPages(pages, options = {}) {
  const {
    questionCount = 10,
    questionTypes = ['mcq', 'fill_blank', 'true_false', 'direct', 'match'],
    difficulty = 'medium',
    seed = Date.now(),
    excludeSignatures = [],
    pdfName = 'Document.pdf',
  } = options;

  const allowedTypes = new Set(
    questionTypes && questionTypes.length > 0
      ? questionTypes
      : ['mcq', 'fill_blank', 'true_false', 'direct', 'match']
  );

  const rng = createRng(seed);
  const kb = extractKnowledgeBase(pages);
  const { facts, pools } = kb;
  const excludedSet = new Set(excludeSignatures);

  const candidates = [];

  const pushCandidate = (cand) => {
    if (!cand || !cand.question || !cand.factSignature) return;
    if (excludedSet.has(cand.factSignature)) return;
    candidates.push({
      ...cand,
      questionTokens: tokenizeContent(cand.question),
    });
  };

  // --- 1. GENERATE MCQ CANDIDATES ---
  if (allowedTypes.has('mcq')) {
    // Definition MCQs
    for (const f of facts.definitions) {
      // Term-as-answer MCQ ("Which term refers to...")
      const termDistractors = pickPoolDistractors(f.term, pools.terms, rng, 3);
      if (termDistractors.length === 3) {
        const opts = shuffleWithRng([f.term, ...termDistractors], rng);
        pushCandidate({
          type: 'mcq',
          category: 'definition',
          question: `Which term is described as "${f.definition}"?`,
          options: opts,
          correctAnswer: f.term,
          explanation: `${f.term} refers to ${f.definition}. (Source: ${pdfName}, Page ${f.pageNumber})`,
          sourcePage: f.pageNumber,
          sourceExcerpt: f.sentence,
          difficulty: estimateDifficulty('mcq', f.sentence, f.term),
          qualityScore: 92,
          factSignature: `def_term:${normalizeForCompare(f.sentence)}`,
        });
      }

      // Definition-as-answer MCQ ("What is <Term>?")
      if (f.definition.split(/\s+/).length <= 18) {
        const defDistractors = pickPoolDistractors(f.definition, pools.definitions, rng, 3);
        if (defDistractors.length === 3) {
          const cleanCorrect = capitalizeFirst(trimTrailingPeriod(f.definition));
          const cleanDist = defDistractors.map((d) => capitalizeFirst(trimTrailingPeriod(d)));
          const opts = shuffleWithRng([cleanCorrect, ...cleanDist], rng);
          pushCandidate({
            type: 'mcq',
            category: 'definition',
            question: `Which of the following best describes ${f.term}?`,
            options: opts,
            correctAnswer: cleanCorrect,
            explanation: `According to the text: "${f.sentence}" (Page ${f.pageNumber})`,
            sourcePage: f.pageNumber,
            sourceExcerpt: f.sentence,
            difficulty: estimateDifficulty('mcq', f.sentence, cleanCorrect),
            qualityScore: 90,
            factSignature: `def_desc:${normalizeForCompare(f.sentence)}`,
          });
        }
      }
    }

    // Date MCQs
    for (const f of facts.dates) {
      const answer = f.isYear ? String(f.yearNumeric) : f.datePhrase;
      const dist = generateNumericDistractors(
        answer,
        f.isYear ? pools.years : pools.dates,
        rng,
        3
      );
      if (dist.length === 3) {
        const opts = shuffleWithRng([answer, ...dist], rng);
        pushCandidate({
          type: 'mcq',
          category: 'date',
          question: buildWhenQuestion(f),
          options: opts,
          correctAnswer: answer,
          explanation: `The correct date/year is ${answer}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
          sourcePage: f.pageNumber,
          sourceExcerpt: f.sentence,
          difficulty: estimateDifficulty('mcq', f.sentence, answer),
          qualityScore: 89,
          factSignature: `date:${normalizeForCompare(f.sentence)}`,
        });
      }
    }

    // Person MCQs
    for (const f of facts.people) {
      const dist = pickPoolDistractors(f.person, pools.people, rng, 3);
      if (dist.length === 3) {
        const opts = shuffleWithRng([f.person, ...dist], rng);
        pushCandidate({
          type: 'mcq',
          category: 'person',
          question: buildPersonQuestion(f),
          options: opts,
          correctAnswer: f.person,
          explanation: `The correct person is ${f.person}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
          sourcePage: f.pageNumber,
          sourceExcerpt: f.sentence,
          difficulty: estimateDifficulty('mcq', f.sentence, f.person),
          qualityScore: 91,
          factSignature: `person:${normalizeForCompare(f.sentence)}`,
        });
      }
    }

    // Place MCQs
    for (const f of facts.places) {
      const dist = pickPoolDistractors(f.place, pools.places, rng, 3);
      if (dist.length === 3) {
        const opts = shuffleWithRng([f.place, ...dist], rng);
        pushCandidate({
          type: 'mcq',
          category: 'place',
          question: buildWhereQuestion(f),
          options: opts,
          correctAnswer: f.place,
          explanation: `The correct location is ${f.place}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
          sourcePage: f.pageNumber,
          sourceExcerpt: f.sentence,
          difficulty: estimateDifficulty('mcq', f.sentence, f.place),
          qualityScore: 88,
          factSignature: `place:${normalizeForCompare(f.sentence)}`,
        });
      }
    }

    // Function / Purpose MCQs
    for (const f of facts.functions) {
      if (f.purpose.split(/\s+/).length <= 16) {
        const dist = pickPoolDistractors(f.purpose, pools.functions, rng, 3);
        if (dist.length === 3) {
          const cleanCorrect = capitalizeFirst(trimTrailingPeriod(f.purpose));
          const cleanDist = dist.map((d) => capitalizeFirst(trimTrailingPeriod(d)));
          const opts = shuffleWithRng([cleanCorrect, ...cleanDist], rng);
          pushCandidate({
            type: 'mcq',
            category: 'function',
            question: buildFunctionQuestion(f),
            options: opts,
            correctAnswer: cleanCorrect,
            explanation: `Source (Page ${f.pageNumber}): "${f.sentence}"`,
            sourcePage: f.pageNumber,
            sourceExcerpt: f.sentence,
            difficulty: estimateDifficulty('mcq', f.sentence, cleanCorrect),
            qualityScore: 86,
            factSignature: `func:${normalizeForCompare(f.sentence)}`,
          });
        }
      }
    }

    // Quantity MCQs
    for (const f of facts.quantities) {
      const dist = generateNumericDistractors(f.rawNumber, pools.numbers, rng, 3);
      if (dist.length === 3) {
        const opts = shuffleWithRng([f.rawNumber, ...dist], rng);
        pushCandidate({
          type: 'mcq',
          category: 'quantity',
          question: buildQuantityQuestion(f),
          options: opts,
          correctAnswer: f.rawNumber,
          explanation: `The exact value from the PDF is ${f.rawNumber}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
          sourcePage: f.pageNumber,
          sourceExcerpt: f.sentence,
          difficulty: estimateDifficulty('mcq', f.sentence, f.rawNumber),
          qualityScore: 87,
          factSignature: `qty:${normalizeForCompare(f.sentence)}`,
        });
      }
    }

    // Multi-Statement Evaluation MCQs for Hard / Very Hard competitive exam mode
    if (difficulty === 'hard' || difficulty === 'very_hard') {
      const allFactsForStatements = shuffleWithRng(
        [
          ...facts.definitions,
          ...facts.dates,
          ...facts.people,
          ...facts.places,
          ...facts.quantities,
          ...facts.functions,
        ],
        rng
      );

      for (let i = 0; i + 2 < allFactsForStatements.length; i += 3) {
        const triple = allFactsForStatements.slice(i, i + 3);
        const stmtItems = triple.map((fact, idx) => {
          const makeFalse = idx % 2 === 1 || (i + idx) % 3 === 2;
          if (makeFalse) {
            const mutated = createFalseStatement(fact, pools, rng);
            if (mutated) {
              return {
                num: idx + 1,
                text: mutated.statement,
                isTrue: false,
                reason: mutated.explanation,
                page: fact.pageNumber,
                excerpt: fact.sentence,
              };
            }
          }
          return {
            num: idx + 1,
            text: fact.sentence,
            isTrue: true,
            reason: `Statement ${idx + 1} is directly supported on Page ${fact.pageNumber}.`,
            page: fact.pageNumber,
            excerpt: fact.sentence,
          };
        });

        const trueNums = stmtItems.filter((s) => s.isTrue).map((s) => s.num);
        if (trueNums.length === 0) continue;

        const formatCombo = (nums) => {
          if (nums.length === 1) return `${nums[0]} only`;
          if (nums.length === 2) return `${nums[0]} and ${nums[1]} only`;
          return '1, 2 and 3';
        };

        const correctLabel = formatCombo(trueNums);
        const allCombos = [
          '1 only',
          '2 only',
          '3 only',
          '1 and 2 only',
          '2 and 3 only',
          '1 and 3 only',
          '1, 2 and 3',
        ];
        const distCombos = shuffleWithRng(
          allCombos.filter((c) => c !== correctLabel),
          rng
        ).slice(0, 3);

        const stem = `Consider the following statements based on the document:\n1. ${stmtItems[0].text}\n2. ${stmtItems[1].text}\n3. ${stmtItems[2].text}\nWhich of the statements given above is/are correct?`;

        pushCandidate({
          type: 'mcq',
          category: 'multi_statement',
          question: stem,
          options: shuffleWithRng([correctLabel, ...distCombos], rng),
          correctAnswer: correctLabel,
          explanation: stmtItems.map((s) => `(${s.num}) ${s.reason}`).join(' '),
          sourcePage: stmtItems[0].page,
          sourceExcerpt: stmtItems.map((s) => s.excerpt).join(' '),
          difficulty: 'very_hard',
          qualityScore: 95,
          factSignature: `multi_stmt:${stmtItems.map((s) => normalizeForCompare(s.excerpt)).sort().join('|')}`,
        });
      }
    }
  }

  // --- 2. GENERATE FILL IN THE BLANKS ---
  if (allowedTypes.has('fill_blank')) {
    const addBlank = (sentence, target, pageNumber, category, sigPrefix, score) => {
      if (!target || target.length < 2) return;
      const idx = sentence.indexOf(target);
      if (idx === -1) return;
      const blanked = sentence.slice(0, idx) + '________' + sentence.slice(idx + target.length);
      if (blanked === sentence) return;

      pushCandidate({
        type: 'fill_blank',
        category,
        question: blanked,
        correctAnswer: target,
        acceptedAnswers: [target],
        hint: `${target.split(/\s+/).length} word(s), starts with "${target[0]}"`,
        explanation: `The missing ${category} is "${target}". Full statement (Page ${pageNumber}): "${sentence}"`,
        sourcePage: pageNumber,
        sourceExcerpt: sentence,
        difficulty: estimateDifficulty('fill_blank', sentence, target),
        qualityScore: score,
        factSignature: `${sigPrefix}:${normalizeForCompare(sentence)}`,
      });
    };

    for (const f of facts.definitions) {
      addBlank(f.sentence, f.term, f.pageNumber, 'term', 'def_term', 86);
    }
    for (const f of facts.people) {
      addBlank(f.sentence, f.person, f.pageNumber, 'person', 'person', 85);
    }
    for (const f of facts.dates) {
      const target = f.isYear ? String(f.yearNumeric) : f.datePhrase;
      addBlank(f.sentence, target, f.pageNumber, 'date', 'date', 84);
    }
    for (const f of facts.places) {
      addBlank(f.sentence, f.place, f.pageNumber, 'place', 'place', 83);
    }
    for (const f of facts.quantities) {
      addBlank(f.sentence, f.rawNumber, f.pageNumber, 'quantity', 'qty', 84);
    }

    // Salient sentences fallback for Fill in the Blank using capitalized domain entities
    for (const sObj of facts.salientSentences) {
      const entityMatch = sObj.text.slice(1).match(/\b([A-Z][a-zA-Z0-9-]{3,24}(?:\s+[A-Z][a-zA-Z0-9-]{2,20})?)\b/);
      if (entityMatch) {
        const entity = entityMatch[1];
        if (!/^(January|February|March|April|May|June|July|August|September|October|November|December|Table|Figure|Chapter|Section)$/.test(entity)) {
          addBlank(sObj.text, entity, sObj.pageNumber, 'concept', 'salient', 74);
        }
      }
    }
  }

  // --- 3. GENERATE TRUE / FALSE ---
  if (allowedTypes.has('true_false')) {
    const allStructured = [
      ...facts.definitions,
      ...facts.dates,
      ...facts.people,
      ...facts.places,
      ...facts.quantities,
      ...facts.functions,
    ];

    const shuffledStructured = shuffleWithRng(allStructured, rng);

    shuffledStructured.forEach((f, idx) => {
      const preferFalse = idx % 2 === 1;
      if (preferFalse) {
        const falseVersion = createFalseStatement(f, pools, rng);
        if (falseVersion) {
          pushCandidate({
            type: 'true_false',
            category: f.type,
            question: falseVersion.statement,
            options: ['True', 'False'],
            correctAnswer: 'False',
            explanation: falseVersion.explanation,
            sourcePage: f.pageNumber,
            sourceExcerpt: f.sentence,
            difficulty: estimateDifficulty('true_false', falseVersion.statement, 'False'),
            qualityScore: 86,
            factSignature: `tf:${normalizeForCompare(f.sentence)}`,
          });
          return;
        }
      }

      pushCandidate({
        type: 'true_false',
        category: f.type,
        question: f.sentence,
        options: ['True', 'False'],
        correctAnswer: 'True',
        explanation: `True. This statement is directly supported by the PDF (Page ${f.pageNumber}).`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('true_false', f.sentence, 'True'),
        qualityScore: 82,
        factSignature: `tf:${normalizeForCompare(f.sentence)}`,
      });
    });

    // Additional salient sentences if needed
    for (const sObj of facts.salientSentences.slice(0, 12)) {
      pushCandidate({
        type: 'true_false',
        category: 'concept',
        question: sObj.text,
        options: ['True', 'False'],
        correctAnswer: 'True',
        explanation: `True. This statement appears verbatim on Page ${sObj.pageNumber} of the PDF.`,
        sourcePage: sObj.pageNumber,
        sourceExcerpt: sObj.text,
        difficulty: estimateDifficulty('true_false', sObj.text, 'True'),
        qualityScore: 72,
        factSignature: `tf:${normalizeForCompare(sObj.text)}`,
      });
    }
  }

  // --- 4. GENERATE DIRECT FACTUAL QUESTIONS ---
  if (allowedTypes.has('direct')) {
    for (const f of facts.definitions) {
      pushCandidate({
        type: 'direct',
        category: 'definition',
        question: `What is ${f.term}?`,
        correctAnswer: capitalizeFirst(trimTrailingPeriod(f.definition)),
        explanation: `According to the PDF (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, f.definition),
        qualityScore: 85,
        factSignature: `direct_def:${normalizeForCompare(f.sentence)}`,
      });
    }

    for (const f of facts.people) {
      pushCandidate({
        type: 'direct',
        category: 'person',
        question: buildPersonQuestion(f),
        correctAnswer: f.person,
        explanation: `Answer: ${f.person}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, f.person),
        qualityScore: 88,
        factSignature: `person:${normalizeForCompare(f.sentence)}`,
      });
    }

    for (const f of facts.dates) {
      const answer = f.isYear ? String(f.yearNumeric) : f.datePhrase;
      pushCandidate({
        type: 'direct',
        category: 'date',
        question: buildWhenQuestion(f),
        correctAnswer: answer,
        explanation: `Answer: ${answer}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, answer),
        qualityScore: 86,
        factSignature: `date:${normalizeForCompare(f.sentence)}`,
      });
    }

    for (const f of facts.places) {
      pushCandidate({
        type: 'direct',
        category: 'place',
        question: buildWhereQuestion(f),
        correctAnswer: f.place,
        explanation: `Answer: ${f.place}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, f.place),
        qualityScore: 85,
        factSignature: `place:${normalizeForCompare(f.sentence)}`,
      });
    }

    for (const f of facts.functions) {
      pushCandidate({
        type: 'direct',
        category: 'function',
        question: buildFunctionQuestion(f),
        correctAnswer: capitalizeFirst(trimTrailingPeriod(f.purpose)),
        explanation: `Source (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, f.purpose),
        qualityScore: 84,
        factSignature: `func:${normalizeForCompare(f.sentence)}`,
      });
    }

    for (const f of facts.quantities) {
      pushCandidate({
        type: 'direct',
        category: 'quantity',
        question: buildQuantityQuestion(f),
        correctAnswer: f.rawNumber,
        explanation: `Answer: ${f.rawNumber}. Source (Page ${f.pageNumber}): "${f.sentence}"`,
        sourcePage: f.pageNumber,
        sourceExcerpt: f.sentence,
        difficulty: estimateDifficulty('direct', f.sentence, f.rawNumber),
        qualityScore: 84,
        factSignature: `qty:${normalizeForCompare(f.sentence)}`,
      });
    }
  }

  // --- 5. GENERATE MATCH THE FOLLOWING ---
  if (allowedTypes.has('match')) {
    const buildMatchQuestion = (title, rawPairs, category, pageList) => {
      // Deduplicate both left and right items cleanly
      const cleanPairs = [];
      const seenLeft = new Set();
      const seenRight = new Set();
      for (const p of shuffleWithRng(rawPairs, rng)) {
        const lNorm = normalizeForCompare(p.left);
        const rNorm = normalizeForCompare(p.right);
        if (!lNorm || !rNorm || seenLeft.has(lNorm) || seenRight.has(rNorm)) continue;
        seenLeft.add(lNorm);
        seenRight.add(rNorm);
        cleanPairs.push({
          id: `pair_${cleanPairs.length + 1}`,
          left: p.left,
          right: p.right,
          sourcePage: p.pageNumber,
          sourceExcerpt: p.sentence,
        });
        if (cleanPairs.length >= 4) break;
      }

      if (cleanPairs.length < 3) return null;

      let rightItems = shuffleWithRng(
        cleanPairs.map((p) => p.right),
        rng
      );
      // Ensure not identically aligned
      if (rightItems.every((r, idx) => r === cleanPairs[idx].right) && rightItems.length > 1) {
        rightItems = [...rightItems.slice(1), rightItems[0]];
      }

      return {
        type: 'match',
        category,
        question: title,
        pairs: cleanPairs,
        rightOptions: rightItems,
        correctAnswer: cleanPairs.reduce((acc, p) => {
          acc[p.left] = p.right;
          return acc;
        }, {}),
        explanation: cleanPairs.map((p) => `${p.left} → ${p.right} (Page ${p.sourcePage})`).join(' | '),
        sourcePage: pageList[0] || cleanPairs[0].sourcePage,
        sourceExcerpt: cleanPairs.map((p) => `[Page ${p.sourcePage}] ${p.sourceExcerpt}`).join(' '),
        difficulty: 'medium',
        qualityScore: 89,
        factSignature: `match:${category}:${cleanPairs.map((p) => normalizeForCompare(p.left)).sort().join('|')}`,
      };
    };

    if (facts.definitions.length >= 3) {
      const pairs = facts.definitions
        .filter((f) => f.definition.length <= 95)
        .map((f) => ({
          left: f.term,
          right: capitalizeFirst(trimTrailingPeriod(f.definition)),
          pageNumber: f.pageNumber,
          sentence: f.sentence,
        }));
      for (let i = 0; i + 2 < pairs.length; i += 4) {
        const q = buildMatchQuestion(
          'Match each term in Column A with its correct description in Column B:',
          pairs.slice(i, i + 4),
          'definition',
          pairs.slice(i, i + 4).map((p) => p.pageNumber)
        );
        if (q) pushCandidate(q);
      }
    }

    if (facts.people.length >= 3) {
      const pairs = facts.people.map((f) => ({
        left: f.person,
        right:
          f.pattern === 'active'
            ? capitalizeFirst(`${f.verb} ${trimTrailingPeriod(f.objectClause)}`)
            : f.pattern === 'passive'
            ? capitalizeFirst(`${f.verb} ${lowerFirstIfNotProper(f.subject)}`)
            : capitalizeFirst(`${f.role} of ${f.entity}`),
        pageNumber: f.pageNumber,
        sentence: f.sentence,
      }));
      const q = buildMatchQuestion(
        'Match each person with their corresponding contribution or role:',
        pairs,
        'person',
        pairs.map((p) => p.pageNumber)
      );
      if (q) pushCandidate(q);
    }

    if (facts.dates.length >= 3) {
      const pairs = facts.dates.map((f) => {
        const cleanedClause = f.eventClause.replace(
          /\s+and\s+(?:[a-z]+ed|came|went|became|took|made|led|had|was|were)\b.*$/i,
          ''
        );
        return {
          left: f.isYear ? String(f.yearNumeric) : f.datePhrase,
          right: capitalizeFirst(trimTrailingPeriod(cleanedClause)),
          pageNumber: f.pageNumber,
          sentence: f.sentence,
        };
      });
      const q = buildMatchQuestion(
        'Match each date/year with the corresponding event from the text:',
        pairs,
        'date',
        pairs.map((p) => p.pageNumber)
      );
      if (q) pushCandidate(q);
    }

    if (facts.places.length >= 3) {
      const pairs = facts.places.map((f) => ({
        left: capitalizeFirst(f.subject),
        right: f.place,
        pageNumber: f.pageNumber,
        sentence: f.sentence,
      }));
      const q = buildMatchQuestion(
        'Match each subject with its associated place or capital:',
        pairs,
        'place',
        pairs.map((p) => p.pageNumber)
      );
      if (q) pushCandidate(q);
    }
  }

  // --- SELECTION, DIFFICULTY RANKING & DEDUPLICATION ---
  const filteredCandidates =
    difficulty === 'very_hard'
      ? candidates.filter((c) => c.difficulty === 'very_hard' || c.difficulty === 'hard')
      : candidates;

  const difficultyRank = (qDiff) => {
    if (qDiff === difficulty) return 4;
    if (
      (difficulty === 'very_hard' && qDiff === 'hard') ||
      (difficulty === 'hard' && (qDiff === 'very_hard' || qDiff === 'medium')) ||
      (difficulty === 'medium' && (qDiff === 'easy' || qDiff === 'hard')) ||
      (difficulty === 'easy' && qDiff === 'medium')
    ) {
      return 2;
    }
    return 1;
  };

  // Add slight jitter with rng so "Generate New Set" picks fresh ordering among equal-tier items
  const ranked = filteredCandidates
    .map((c) => ({
      ...c,
      rankScore: difficultyRank(c.difficulty) * 100 + c.qualityScore + rng() * 12,
    }))
    .sort((a, b) => b.rankScore - a.rankScore);

  const selected = [];
  const usedSignatures = new Set();
  const usedSentences = new Set();
  const typeCounts = new Map();

  // Round-robin type balancing + duplicate prevention
  const tryPick = (enforceUniqueSentence, enforceTypeBalance) => {
    const maxPerType = Math.max(2, Math.ceil(questionCount / Math.max(1, allowedTypes.size)) + 1);

    for (const cand of ranked) {
      if (selected.length >= questionCount) break;
      if (usedSignatures.has(cand.factSignature)) continue;

      const excerptNorm = normalizeForCompare(cand.sourceExcerpt || '');
      if (enforceUniqueSentence && cand.type !== 'match' && usedSentences.has(excerptNorm)) {
        continue;
      }

      const currentTypeCount = typeCounts.get(cand.type) || 0;
      if (enforceTypeBalance && currentTypeCount >= maxPerType) continue;

      // Prevent near-identical question stems
      const isDuplicateStem = selected.some(
        (existing) =>
          existing.type === cand.type &&
          jaccardSimilarity(existing.questionTokens, cand.questionTokens) > 0.58
      );
      if (isDuplicateStem) continue;

      usedSignatures.add(cand.factSignature);
      if (cand.type !== 'match') usedSentences.add(excerptNorm);
      typeCounts.set(cand.type, currentTypeCount + 1);

      const {
        questionTokens: _questionTokens,
        rankScore: _rankScore,
        qualityScore: _qualityScore,
        ...cleanQuestion
      } = cand;
      selected.push({
        ...cleanQuestion,
        id: `q_${selected.length + 1}_${Math.floor(rng() * 100000)}`,
      });
    }
  };

  // Pass 1: Strict unique facts + balanced question types
  tryPick(true, true);
  // Pass 2: Relax type balance if needed while keeping unique source sentences
  if (selected.length < questionCount) {
    tryPick(true, false);
  }
  // Pass 3: Allow a different question format on the same sentence only if still short
  if (selected.length < questionCount) {
    tryPick(false, false);
  }

  // Interleave question types cleanly so all MCQs aren't clumped together
  const finalQuestions = shuffleWithRng(selected, rng).map((q, idx) => ({
    ...q,
    number: idx + 1,
  }));

  const warnings = [];
  if (finalQuestions.length === 0) {
    warnings.push(
      'Could not extract enough clear, complete factual sentences matching your selected question types. Try enabling more question types or uploading a text-rich educational PDF.'
    );
  } else if (finalQuestions.length < questionCount) {
    warnings.push(
      `Generated ${finalQuestions.length} high-quality question(s) instead of ${questionCount} to avoid duplicates or low-quality filler questions.`
    );
  }

  return {
    questions: finalQuestions,
    requestedCount: questionCount,
    generatedCount: finalQuestions.length,
    knowledgeStats: kb.stats,
    warnings,
  };
}
