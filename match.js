// Does this line hold what was typed? Used by the page (open tabs, drafts) and by main.js (files on disk), so both agree.
// `loose` wants every word but in any order, whatever their case; without it the query is one phrase, and only all lower case ignores case.
// Gives a function: line -> [[from, to], ...] for the parts that match, or null.
module.exports = function matcher(query, loose = false) {
  const fold = loose || query === query.toLowerCase();
  const words = loose ? query.toLowerCase().split(/\s+/).filter(Boolean) : [query];
  return text => {
    const line = fold ? text.toLowerCase() : text, hits = [];
    for (const w of words) {
      const at = w ? line.indexOf(w) : -1;
      if (at < 0) return null;
      hits.push([at, at + w.length]);
    }
    return hits.length ? hits.sort((a, b) => a[0] - b[0]) : null;
  };
};
// The part of a line worth passing on: some room before the first match, and an end to very long lines.
module.exports.around = (text, hits) => { const skip = Math.max(0, hits[0][0] - 200); return { text: text.slice(skip, skip + 2000), skip }; };
