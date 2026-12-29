// Does this line hold what was typed? Used by the page (open tabs, drafts) and by main.js (files on disk), so both agree.
// `loose` wants every word but in any order; without it the query is one phrase. All lower case ignores case.
// Gives a function: line -> [[from, to], ...] for the parts that match, or null.
module.exports = function matcher(query, loose = false) {
  const fold = query === query.toLowerCase();
  const words = loose ? query.split(/\s+/).filter(Boolean) : [query];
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
