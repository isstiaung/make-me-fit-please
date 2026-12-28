// Common protein foods to pick a checklist from at setup, across ways of eating. Protein and
// calories are typical values for the portion; each can be changed later in Settings.
export type Food = { label: string; quantity: string; protein_g: number; kcal: number };

const food = (label: string, quantity: string, protein_g: number, kcal: number): Food => ({ label, quantity, protein_g, kcal });

export const FOOD_GROUPS: { title: string; foods: Food[] }[] = [
  { title: "Eggs and dairy", foods: [
    food("3 eggs", "3 whole eggs", 18, 215), food("Greek yoghurt", "200g", 20, 130), food("Curd or yoghurt", "200g", 7, 120), food("Cottage cheese", "200g", 24, 160),
    food("Paneer", "100g", 18, 270), food("Halloumi", "80g", 17, 250), food("Milk", "400ml", 14, 200), food("Skyr", "200g", 22, 130), food("Cheddar", "40g", 10, 165),
  ] },
  { title: "Meat and poultry", foods: [
    food("Chicken breast", "150g cooked", 46, 250), food("Chicken thigh", "150g cooked", 37, 310), food("Turkey", "150g cooked", 44, 220), food("Lean beef", "150g cooked", 40, 320),
    food("Pork loin", "150g cooked", 40, 300), food("Lamb", "150g cooked", 37, 380), food("Lean mince", "150g cooked", 38, 330),
  ] },
  { title: "Fish and seafood", foods: [
    food("Tuna", "1 tin, drained", 26, 120), food("Salmon", "150g cooked", 33, 310), food("White fish", "150g cooked", 34, 160), food("Prawns", "150g cooked", 30, 150),
    food("Sardines", "1 tin, drained", 22, 190), food("Mackerel", "120g cooked", 28, 310),
  ] },
  { title: "Beans, lentils and soy", foods: [
    food("Tofu", "150g", 20, 190), food("Tempeh", "100g", 19, 195), food("Soy chunks", "50g dry", 26, 170), food("Edamame", "150g", 17, 180), food("Lentils or dal", "200g cooked", 18, 230),
    food("Chickpeas", "200g cooked", 17, 320), food("Black beans", "200g cooked", 17, 260), food("Kidney beans", "200g cooked", 17, 250), food("Hummus", "100g", 8, 240), food("Soy milk", "400ml", 14, 160),
  ] },
  { title: "Powders, nuts and grains", foods: [
    food("Whey protein", "1 scoop", 24, 120), food("Whey, second scoop", "1 scoop", 24, 120), food("Plant protein powder", "1 scoop", 21, 120), food("Protein bar", "1 bar", 20, 200),
    food("Seitan", "100g", 25, 150), food("Peanuts", "40g", 10, 230), food("Peanut butter", "2 tablespoons", 8, 190), food("Almonds", "40g", 8, 230), food("Pumpkin seeds", "30g", 9, 170), food("Quinoa", "200g cooked", 9, 240),
  ] },
];
