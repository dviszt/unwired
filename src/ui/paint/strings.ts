// Texts of the paint and motion workspaces (Hungarian and English).
import { useLang } from '../../i18n';

const hu = {
  face: 'Arc (FaceApp)', back: 'Galéria', actions: 'Műveletek', adjust: 'Korrekciók', select: 'Kijelölés', transform: 'Átalakítás', brush: 'Ecset', smudge: 'Maszatoló', eraser: 'Radír', layers: 'Rétegek', color: 'Szín', fill: 'Kitöltés',
  size: 'Méret', opacity: 'Átlátszatlanság', eyedrop: 'Színpipetta', undo: 'Visszavonás', redo: 'Újra',
  loading: 'Vászon betöltése…', saved: 'Mentve',
  layer: 'Réteg', newLayer: 'Új réteg', group: 'Csoportosítás', ungroup: 'Csoport bontása', duplicate: 'Kettőzés', delete: 'Törlés', mergeDown: 'Összevonás lefelé', flatten: 'Egybeolvasztás',
  rename: 'Átnevezés', lock: 'Zárolás', alphaLock: 'Alfa zár', clip: 'Vágómaszk', mask: 'Rétegmaszk', addMask: 'Maszk hozzáadása', applyMask: 'Maszk alkalmazása', deleteMask: 'Maszk törlése', editMask: 'Maszk szerkesztése', editLayer: 'Réteg szerkesztése',
  blend: 'Keverési mód', background: 'Háttér', transparent: 'Átlátszó', hide: 'Elrejtés', show: 'Megjelenítés', selectContents: 'Tartalom kijelölése', clearLayer: 'Réteg törlése', fillLayer: 'Réteg kitöltése', invertLayer: 'Invertálás',
  editText: 'Szöveg szerkesztése', adjustLayer: 'Korrekciós réteg', layerLimit: 'Elérted a rétegek számának határát.',
  blends: { normal: 'Normál', multiply: 'Szorzás', darken: 'Sötétítés', 'color-burn': 'Színégetés', screen: 'Képernyő', lighten: 'Világosítás', 'color-dodge': 'Színfakítás', add: 'Hozzáadás', overlay: 'Átfedés', 'soft-light': 'Lágy fény', 'hard-light': 'Kemény fény', difference: 'Különbség', exclusion: 'Kizárás', hue: 'Színárnyalat', saturation: 'Telítettség', color: 'Szín', luminosity: 'Fényesség' } as Record<string, string>,
  brushGroups: { ink: 'Tinta', sketch: 'Vázlat', paint: 'Festés', air: 'Airbrush', texture: 'Textúra', light: 'Fény' } as Record<string, string>,
  brushSettings: 'Ecsetbeállítások', streamline: 'Simítás (StreamLine)', pressureCurve: 'Nyomásérzékenység', pressureSoft: 'lágy', pressureHard: 'kemény', smudgeStrength: 'Maszatolás ereje',
  recent: 'Legutóbbi', palette: 'Paletta', hex: 'Hex',
  // selection
  selRect: 'Téglalap', selEllipse: 'Ellipszis', selLasso: 'Lasszó', selWand: 'Varázspálca', selColor: 'Színtartomány', selSubject: 'Téma (AI)', selBackground: 'Háttér (AI)', selSky: 'Égbolt (AI)', selPeople: 'Emberek (AI)',
  modeReplace: 'Új', modeAdd: 'Hozzáad', modeSub: 'Kivon', modeInt: 'Metszet', tolerance: 'Tűrés', fuzz: 'Tartomány', feather: 'Elmosás', grow: 'Bővítés', shrink: 'Szűkítés',
  invert: 'Fordított', deselect: 'Kijelölés megszüntetése', selectAll: 'Összes', copyPaste: 'Új rétegre', cut: 'Kivágás', clear: 'Törlés', fillSel: 'Kitöltés', removeBg: 'Háttér eltávolítása', contentFill: 'Tartalomkitöltés (AI)', recolor: 'Átszínezés',
  tapToPick: 'Koppints a képre a szín kiválasztásához', tapToSelect: 'Koppints arra a területre', aiWorking: 'AI dolgozik…', noSelection: 'Nincs kijelölés', removedBg: 'Háttér eltávolítva (rétegmaszk)',
  // adjustments
  filters: { hsb: 'Színárnyalat, telítettség, fényerő', replace: 'Szín cseréje', balance: 'Színegyensúly', levels: 'Szintek', gradient: 'Színátmenet-térkép', blur: 'Gauss-elmosás', sharpen: 'Élesítés', noise: 'Zaj', bloom: 'Ragyogás', invert: 'Invertálás', mono: 'Fekete-fehér', posterize: 'Poszterizálás' } as Record<string, string>,
  hue: 'Színárnyalat', sat: 'Telítettség', light: 'Fényerő', colorize: 'Színezés', targetColor: 'Csak ez a szín', anyColor: 'Minden szín', pickTarget: 'Válassz színt a képről',
  shadows: 'Árnyékok', mids: 'Középtónusok', highs: 'Csúcsfények', cyanRed: 'Cián – Vörös', magentaGreen: 'Bíbor – Zöld', yellowBlue: 'Sárga – Kék',
  black: 'Fekete pont', white: 'Fehér pont', gamma: 'Középtónus', radius: 'Sugár', amount: 'Erősség', levelsN: 'Szintek', apply: 'Alkalmaz', cancel: 'Mégse', previewNote: 'Előnézet; az Alkalmaz teljes felbontásban dolgozik.',
  adjustLayers: 'Korrekciós réteg (nem roncsoló)', adjustKinds: { hsb: 'Színárnyalat / telítettség', bc: 'Fényerő / kontraszt', bw: 'Fekete-fehér', invert: 'Invertálás', sepia: 'Szépia', blur: 'Elmosás' } as Record<string, string>,
  // actions
  addPhoto: 'Fotó beszúrása', addText: 'Szöveg hozzáadása', canvas: 'Vászon', flipCanvasH: 'Vászon tükrözése vízszintesen', flipCanvasV: 'Vászon tükrözése függőlegesen', symmetry: 'Szimmetria',
  symOff: 'Ki', symV: 'Függőleges', symH: 'Vízszintes', symQ: 'Négyfelé', symR: 'Körkörös', penOnly: 'Csak a toll rajzol (ujj navigál)', export: 'Exportálás', exportPng: 'PNG (átlátszó háttérrel)', exportJpg: 'JPEG', exportWebp: 'WebP', exportPsd: 'PSD (Photoshop, rétegekkel)', exportLayer: 'Kijelölt réteg PNG-ként',
  exporting: 'Exportálás…', exported: 'Elkészült', share: 'Megosztás', download: 'Mentés', help: 'Gesztusok', helpText: 'Két ujjas koppintás: visszavonás · Három ujjas: újra · Két ujj: mozgatás, nagyítás, forgatás · Ujj nyomva tartása: színpipetta · Vonal végén megállva: tökéletes egyenes/kör/téglalap (QuickShape) · Szín áthúzása a vászonra: kitöltés · S-Pen gomb nyomva: radír',
  // text
  text: 'Szöveg', font: 'Betűtípus', weight: 'Vastagság', italic: 'Dőlt', align: 'Igazítás', lineHeight: 'Sortáv', letterSpacing: 'Betűköz', outline: 'Körvonal', shadow: 'Árnyék', typeHere: 'Írd ide a szöveget',
  // transform
  flipH: 'Tükrözés ↔', flipV: 'Tükrözés ↕', rotate90: 'Forgatás 90°', fitCanvas: 'Vászonhoz igazítás', reset: 'Visszaállítás', done: 'Kész',
  // new canvas
  newCanvas: 'Új vászon', fromPhoto: 'Fotóból', importPsd: 'PSD megnyitása', custom: 'Egyéni méret', width: 'Szélesség', height: 'Magasság', create: 'Létrehozás', presets: 'Méretek', untitled: 'Névtelen rajz',
  liquify: 'Folyósítás (Liquify)', liquifyModes: { push: 'Tolás', twirlR: 'Csavarás ↻', twirlL: 'Csavarás ↺', pinch: 'Összehúzás', expand: 'Felfújás' } as Record<string, string>, gradient: 'Színátmenet', gradLinear: 'Lineáris', gradRadial: 'Sugaras', gradTwo: 'Két szín', gradHint: 'Húzz a vásznon',
  quickShape: 'QuickShape', eyedropTip: 'Szín felvéve', filled: 'Kitöltve', nothingToFill: 'Itt nincs mit kitölteni', locked: 'A réteg zárolva van', notRaster: 'Erre a rétegre nem lehet festeni',
};
const en: typeof hu = {
  face: 'Face (FaceApp)', back: 'Gallery', actions: 'Actions', adjust: 'Adjustments', select: 'Selection', transform: 'Transform', brush: 'Brush', smudge: 'Smudge', eraser: 'Eraser', layers: 'Layers', color: 'Colour', fill: 'Fill',
  size: 'Size', opacity: 'Opacity', eyedrop: 'Eyedropper', undo: 'Undo', redo: 'Redo',
  loading: 'Loading canvas…', saved: 'Saved',
  layer: 'Layer', newLayer: 'New layer', group: 'Group', ungroup: 'Ungroup', duplicate: 'Duplicate', delete: 'Delete', mergeDown: 'Merge down', flatten: 'Flatten',
  rename: 'Rename', lock: 'Lock', alphaLock: 'Alpha lock', clip: 'Clipping mask', mask: 'Layer mask', addMask: 'Add mask', applyMask: 'Apply mask', deleteMask: 'Delete mask', editMask: 'Edit mask', editLayer: 'Edit layer',
  blend: 'Blend mode', background: 'Background', transparent: 'Transparent', hide: 'Hide', show: 'Show', selectContents: 'Select contents', clearLayer: 'Clear layer', fillLayer: 'Fill layer', invertLayer: 'Invert',
  editText: 'Edit text', adjustLayer: 'Adjustment layer', layerLimit: 'You reached the layer limit.',
  blends: { normal: 'Normal', multiply: 'Multiply', darken: 'Darken', 'color-burn': 'Colour burn', screen: 'Screen', lighten: 'Lighten', 'color-dodge': 'Colour dodge', add: 'Add', overlay: 'Overlay', 'soft-light': 'Soft light', 'hard-light': 'Hard light', difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Colour', luminosity: 'Luminosity' },
  brushGroups: { ink: 'Inking', sketch: 'Sketching', paint: 'Painting', air: 'Airbrush', texture: 'Texture', light: 'Light' },
  brushSettings: 'Brush settings', streamline: 'StreamLine (smoothing)', pressureCurve: 'Pressure response', pressureSoft: 'soft', pressureHard: 'firm', smudgeStrength: 'Smudge strength',
  recent: 'Recent', palette: 'Palette', hex: 'Hex',
  selRect: 'Rectangle', selEllipse: 'Ellipse', selLasso: 'Lasso', selWand: 'Magic wand', selColor: 'Colour range', selSubject: 'Subject (AI)', selBackground: 'Background (AI)', selSky: 'Sky (AI)', selPeople: 'People (AI)',
  modeReplace: 'New', modeAdd: 'Add', modeSub: 'Subtract', modeInt: 'Intersect', tolerance: 'Tolerance', fuzz: 'Range', feather: 'Feather', grow: 'Expand', shrink: 'Contract',
  invert: 'Invert', deselect: 'Deselect', selectAll: 'All', copyPaste: 'To new layer', cut: 'Cut', clear: 'Clear', fillSel: 'Fill', removeBg: 'Remove background', contentFill: 'Content-aware fill (AI)', recolor: 'Recolour',
  tapToPick: 'Tap the photo to pick the colour', tapToSelect: 'Tap the area', aiWorking: 'AI at work…', noSelection: 'Nothing selected', removedBg: 'Background removed (layer mask)',
  filters: { hsb: 'Hue, saturation, brightness', replace: 'Replace colour', balance: 'Colour balance', levels: 'Levels', gradient: 'Gradient map', blur: 'Gaussian blur', sharpen: 'Sharpen', noise: 'Noise', bloom: 'Bloom', invert: 'Invert', mono: 'Black & white', posterize: 'Posterize' },
  hue: 'Hue', sat: 'Saturation', light: 'Brightness', colorize: 'Colorize', targetColor: 'Only this colour', anyColor: 'All colours', pickTarget: 'Pick a colour from the image',
  shadows: 'Shadows', mids: 'Midtones', highs: 'Highlights', cyanRed: 'Cyan – Red', magentaGreen: 'Magenta – Green', yellowBlue: 'Yellow – Blue',
  black: 'Black point', white: 'White point', gamma: 'Midtones', radius: 'Radius', amount: 'Amount', levelsN: 'Levels', apply: 'Apply', cancel: 'Cancel', previewNote: 'Preview; Apply works at full resolution.',
  adjustLayers: 'Adjustment layer (non-destructive)', adjustKinds: { hsb: 'Hue / saturation', bc: 'Brightness / contrast', bw: 'Black & white', invert: 'Invert', sepia: 'Sepia', blur: 'Blur' },
  addPhoto: 'Insert photo', addText: 'Add text', canvas: 'Canvas', flipCanvasH: 'Flip canvas horizontally', flipCanvasV: 'Flip canvas vertically', symmetry: 'Symmetry',
  symOff: 'Off', symV: 'Vertical', symH: 'Horizontal', symQ: 'Quadrant', symR: 'Radial', penOnly: 'Only the pen draws (fingers navigate)', export: 'Export', exportPng: 'PNG (transparent background)', exportJpg: 'JPEG', exportWebp: 'WebP', exportPsd: 'PSD (Photoshop, with layers)', exportLayer: 'Selected layer as PNG',
  exporting: 'Exporting…', exported: 'Done', share: 'Share', download: 'Save', help: 'Gestures', helpText: 'Two-finger tap: undo · Three-finger tap: redo · Two fingers: move, zoom, rotate · Touch and hold: eyedropper · Hold at the end of a stroke: perfect line/circle/rectangle (QuickShape) · Drag the colour onto the canvas: fill · S-Pen button held: eraser',
  text: 'Text', font: 'Font', weight: 'Weight', italic: 'Italic', align: 'Align', lineHeight: 'Line height', letterSpacing: 'Letter spacing', outline: 'Outline', shadow: 'Shadow', typeHere: 'Type your text',
  flipH: 'Flip ↔', flipV: 'Flip ↕', rotate90: 'Rotate 90°', fitCanvas: 'Fit to canvas', reset: 'Reset', done: 'Done',
  newCanvas: 'New canvas', fromPhoto: 'From photo', importPsd: 'Open PSD', custom: 'Custom size', width: 'Width', height: 'Height', create: 'Create', presets: 'Sizes', untitled: 'Untitled drawing',
  liquify: 'Liquify', liquifyModes: { push: 'Push', twirlR: 'Twirl ↻', twirlL: 'Twirl ↺', pinch: 'Pinch', expand: 'Expand' }, gradient: 'Gradient', gradLinear: 'Linear', gradRadial: 'Radial', gradTwo: 'Two colours', gradHint: 'Drag on the canvas',
  quickShape: 'QuickShape', eyedropTip: 'Colour picked', filled: 'Filled', nothingToFill: 'Nothing to fill here', locked: 'The layer is locked', notRaster: 'You cannot paint on this layer',
};
export type PStrings = typeof hu;
export function useS(): PStrings { return useLang((s) => s.lang) === 'en' ? en : hu; }
