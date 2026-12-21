// What the customer typed at checkout, kept for this browser tab so a reload
// does not empty the form. The uploaded receipt is never stored.
const KEY = 'fxhCheckoutDraft';

export function readDraft() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null') || null; } catch (error) { return null; }
}
export function writeDraft(draft) {
  try { sessionStorage.setItem(KEY, JSON.stringify(draft)); } catch (error) { /* storage blocked: the form still works */ }
}
export function clearDraft() {
  try { sessionStorage.removeItem(KEY); } catch (error) { /* nothing stored */ }
}
