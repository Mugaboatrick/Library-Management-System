const normalizeBookTitle = (value) => String(value || '')
  .normalize('NFKD')
  .replace(/\p{Diacritic}/gu, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const scoreBookTitleMatch = (candidateTitle, requestedTitle) => {
  const candidate = normalizeBookTitle(candidateTitle);
  const requested = normalizeBookTitle(requestedTitle);
  if (!candidate || !requested) return Number.POSITIVE_INFINITY;
  if (candidate === requested) return 0;

  if (candidate.includes(requested) || requested.includes(candidate)) {
    const lengthDifference = Math.abs(candidate.length - requested.length);
    return 1 + (lengthDifference / Math.max(candidate.length, requested.length)) * 0.5;
  }

  const requestedTokens = [...new Set(requested.split(' '))];
  const candidateTokens = [...new Set(candidate.split(' '))];
  const candidateTokenSet = new Set(candidateTokens);
  const overlap = requestedTokens.filter((token) => candidateTokenSet.has(token)).length;
  if (!overlap) return 6;

  const queryCoverage = overlap / requestedTokens.length;
  const unionSize = new Set([...requestedTokens, ...candidateTokens]).size;
  const jaccard = overlap / unionSize;
  return 2 + (1 - (queryCoverage * 0.65 + jaccard * 0.35)) * 4;
};

module.exports = {
  normalizeBookTitle,
  scoreBookTitleMatch,
};
