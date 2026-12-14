// Optional cloud image editing with the user's own Google Gemini API key (bring your own key). The key stays on this
// device (localStorage) and is sent only to Google's API host; photos are sent only after an explicit confirmation.
const KEY = 'unwired.gemini.key', MODEL = 'unwired.gemini.model';
const HOST = 'https://generativelanguage.googleapis.com/v1beta';
export const geminiKey = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
export const setGeminiKey = (k: string) => { try { if (k) localStorage.setItem(KEY, k.trim()); else { localStorage.removeItem(KEY); localStorage.removeItem(MODEL); } } catch { /* ignore */ } };
const validKey = (k: string) => /^[A-Za-z0-9_-]{20,120}$/.test(k);

async function call(path: string, init: RequestInit = {}) {
  const k = geminiKey();
  if (!validKey(k)) throw new Error('nokey');
  const res = await fetch(`${HOST}/${path}`, { ...init, headers: { 'x-goog-api-key': k, 'content-type': 'application/json', ...(init.headers ?? {}) }, referrerPolicy: 'no-referrer', credentials: 'omit' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const msg = body?.error?.message ?? `HTTP ${res.status}`; throw new Error(res.status === 400 && /API key/i.test(msg) ? 'badkey' : res.status === 429 ? 'quota' : msg); }
  return body;
}
/** Picks an image-editing model this key can use (newest "flash image" first), cached. */
export async function pickModel(force = false): Promise<string> {
  if (!force) { try { const m = localStorage.getItem(MODEL); if (m) return m; } catch { /* ignore */ } }
  const list: { name: string; supportedGenerationMethods?: string[] }[] = [];
  let token = '';
  for (let i = 0; i < 5; i++) { const b = await call(`models?pageSize=200${token ? `&pageToken=${token}` : ''}`); list.push(...(b.models ?? [])); token = b.nextPageToken; if (!token) break; }
  const ok = list.filter((m) => /image/i.test(m.name) && !/imagen|embedding/i.test(m.name) && (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  const score = (n: string) => { const v = parseFloat((n.match(/(\d+(\.\d+)?)/) ?? ['0'])[0]); return (/flash/.test(n) ? 1000 : 0) + v * 10 - (/preview/.test(n) ? 1 : 0); };
  ok.sort((a, b) => score(b) - score(a));
  if (!ok.length) throw new Error('nomodel');
  try { localStorage.setItem(MODEL, ok[0]); } catch { /* ignore */ }
  return ok[0];
}
const b64 = async (b: Blob) => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
/** Sends a picture and an instruction; returns the edited picture. */
export async function geminiEdit(image: Blob, prompt: string): Promise<Blob> {
  const model = await pickModel();
  const body = { contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: image.type || 'image/jpeg', data: await b64(image) } }] }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } };
  let r: any;
  try { r = await call(`models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { if ((e as Error).message.includes('not found') || (e as Error).message.includes('404')) { await pickModel(true); return geminiEdit(image, prompt); } throw e; }
  const parts: any[] = r?.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  if (!img) { const why = r?.candidates?.[0]?.finishReason ?? r?.promptFeedback?.blockReason ?? parts.find((p) => p.text)?.text ?? 'no image'; throw new Error(String(why).slice(0, 200)); }
  const data = img.inlineData?.data ?? img.inline_data?.data, mime = img.inlineData?.mimeType ?? img.inline_data?.mime_type ?? 'image/png';
  const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime });
}
/** Checks a key by listing the models (no photo is sent). */
export async function testKey(): Promise<string> { return pickModel(true); }

export interface AiLook { id: string; group: 'age' | 'gender' | 'smile' | 'hair' | 'beard' | 'style' | 'bg'; hu: string; en: string; prompt: string }
const KEEP = 'Keep the same person, identity, pose, framing, clothing, background and lighting; change only what is asked; photorealistic, natural skin texture, no text, same image size.';
export const AI_LOOKS: AiLook[] = [
  { id: 'old', group: 'age', hu: 'Idősebb (≈70)', en: 'Older (≈70)', prompt: 'Make this person look about 70 years old with realistic wrinkles, age spots and grey hair.' },
  { id: 'mid', group: 'age', hu: 'Középkorú (≈50)', en: 'Middle-aged (≈50)', prompt: 'Make this person look about 50 years old, subtle wrinkles and some grey hair.' },
  { id: 'young', group: 'age', hu: 'Fiatalabb', en: 'Younger', prompt: 'Make this person look about 10 years younger, smoother skin, fuller face.' },
  { id: 'teen', group: 'age', hu: 'Tinédzser', en: 'Teenager', prompt: 'Make this adult look like they did around age 18.' },
  { id: 'swap', group: 'gender', hu: 'Nemcsere', en: 'Gender swap', prompt: 'Show how this person would look as the opposite gender, keeping their recognisable features, hairstyle adapted naturally.' },
  { id: 'smile', group: 'smile', hu: 'Mosoly', en: 'Smile', prompt: 'Give this person a natural, warm smile showing teeth.' },
  { id: 'bigsmile', group: 'smile', hu: 'Nagy nevetés', en: 'Big laugh', prompt: 'Make this person laugh happily with a wide open smile.' },
  { id: 'nosmile', group: 'smile', hu: 'Komoly arc', en: 'Neutral', prompt: 'Give this person a calm, neutral closed-mouth expression.' },
  { id: 'wink', group: 'smile', hu: 'Kacsintás', en: 'Wink', prompt: 'Make this person wink with one eye and smile slightly.' },
  { id: 'bob', group: 'hair', hu: 'Bubifrizura', en: 'Bob cut', prompt: 'Give this person a sleek chin-length bob haircut.' },
  { id: 'long', group: 'hair', hu: 'Hosszú haj', en: 'Long hair', prompt: 'Give this person long flowing hair below the shoulders.' },
  { id: 'curly', group: 'hair', hu: 'Göndör haj', en: 'Curly hair', prompt: 'Give this person voluminous curly hair.' },
  { id: 'bangs', group: 'hair', hu: 'Frufru', en: 'Bangs', prompt: 'Give this person straight bangs (fringe).' },
  { id: 'short', group: 'hair', hu: 'Rövid haj', en: 'Short hair', prompt: 'Give this person a short modern haircut.' },
  { id: 'buzz', group: 'hair', hu: 'Gépi rövid', en: 'Buzz cut', prompt: 'Give this person a buzz cut.' },
  { id: 'bald', group: 'hair', hu: 'Kopasz', en: 'Bald', prompt: 'Make this person bald.' },
  { id: 'blonde', group: 'hair', hu: 'Szőke', en: 'Blonde', prompt: 'Change the hair colour to natural blonde.' },
  { id: 'beard', group: 'beard', hu: 'Szakáll', en: 'Full beard', prompt: 'Add a well-groomed full beard.' },
  { id: 'stubble', group: 'beard', hu: 'Borosta', en: 'Stubble', prompt: 'Add light stubble.' },
  { id: 'moustache', group: 'beard', hu: 'Bajusz', en: 'Moustache', prompt: 'Add a classic moustache.' },
  { id: 'goatee', group: 'beard', hu: 'Kecskeszakáll', en: 'Goatee', prompt: 'Add a goatee.' },
  { id: 'shave', group: 'beard', hu: 'Borotvált', en: 'Clean shaven', prompt: 'Remove all facial hair, clean shaven.' },
  { id: 'glam', group: 'style', hu: 'Glamour smink', en: 'Glam makeup', prompt: 'Apply elegant glamorous evening makeup.' },
  { id: 'natural', group: 'style', hu: 'Natúr smink', en: 'Natural makeup', prompt: 'Apply subtle natural no-makeup makeup.' },
  { id: 'pro', group: 'style', hu: 'Profilkép (stúdió)', en: 'Headshot (studio)', prompt: 'Turn this into a professional studio headshot with soft key light and a clean neutral grey background.' },
  { id: 'impression', group: 'style', hu: 'Festmény', en: 'Painting', prompt: 'Render this portrait as a classic oil painting, same composition.' },
  { id: 'bgbeach', group: 'bg', hu: 'Tengerpart háttér', en: 'Beach background', prompt: 'Replace the background with a sunny beach, matching the lighting on the person.' },
  { id: 'bgcity', group: 'bg', hu: 'Város háttér', en: 'City background', prompt: 'Replace the background with an evening city street with bokeh lights.' }
];
export const promptOf = (l: AiLook | string) => `${typeof l === 'string' ? l : l.prompt} ${KEEP}`;
