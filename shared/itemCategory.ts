const RULES: Array<[string, RegExp]> = [
  // Household staples, cleaning products, condiments and ingredients are groceries.
  ['Groceries', /\b(grocery|groceries|vegetable|vegetables|veggie|veggies|fruit|fruits|produce|pantry|milk|bread|rice|flour|egg|eggs|dairy|yogurt|curd|cheese|butter|oil|sauce|sauces|ketchup|mayonnaise|mustard|condiment|spice|spices|washing powder|detergent|laundry|dish soap|dishwash|cleaning|toilet paper|tissue|household supplies)\b/i],
  ['Accommodation', /\b(hotel|hostel|stay|lodging|room|resort|airbnb)\b/i],
  ['Transportation', /\b(taxi|cab|uber|ola|bus|metro|train|flight|fuel|petrol|diesel|parking|toll|transport)\b/i],
  ['Travel', /\b(travel|trip|tour|ticket|sightseeing)\b/i],
  ['Utilities', /\b(electricity|water bill|internet|wifi|gas bill|utility|utilities)\b/i],
  ['Entertainment', /\b(movie|cinema|concert|show|game|entertainment|museum)\b/i],
  ['Shopping', /\b(shopping|clothes|clothing|shirt|shoes|electronics|purchase)\b/i],
  ['Food', /\b(food|meal|dinner|lunch|breakfast|snack|restaurant|coffee|tea|chai|café|cafe|pizza|burger|sandwich|samosa|dessert|juice|beverage|drink)\b/i],
];

export function detectItemCategory(name: string): string {
  const clean = name.trim();
  if (!clean) return 'Other';
  return RULES.find(([, pattern]) => pattern.test(clean))?.[0] ?? 'Other';
}
