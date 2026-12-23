/** The rooms a category can be shown in. Each is a journey the camera walks through. */
export const SCENES = {
  WARDROBE: { name: 'Wardrobe', hint: 'Clothes, shoes, accessories', words: /apparel|cloth|wear|fashion|shoe|bag|jewel|textile garment|saree|panjabi|kurta|shirt|dress/i },
  HOME: { name: 'Living home', hint: 'Cushions, bedding, furniture', words: /home textile|bed|bath|cushion|linen|furnitur|rug|curtain|living|textile/i },
  KITCHEN: { name: 'Kitchen table', hint: 'Tableware, cookware, food', words: /kitchen|dining|table|cook|mug|food|grocer|tea|coffee|drink/i },
  GALLERY: { name: 'Gallery', hint: 'Lamps, art, decor', words: /decor|art|lamp|light|vase|craft|basket|candle/i },
  GIFTS: { name: 'Gift desk', hint: 'Gifts, stationery, books', words: /gift|station|book|toy|card|hamper|pen/i },
  SHOWROOM: { name: 'Showroom', hint: 'Anything else', words: /./ },
} as const;
export type Scene = keyof typeof SCENES;
export const sceneFor = (category: string): Scene => (Object.keys(SCENES) as Scene[]).find((k) => SCENES[k].words.test(category))!;
/** Web addresses keep letters of any script, so Bengali and Nepali names stay readable. */
export const slugify = (text: string, max = 80): string => text.normalize('NFKD').replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').normalize('NFC').toLowerCase().replace(/[’'"]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '') || 'item';
