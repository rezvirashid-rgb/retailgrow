/** The places in each room, in the order they are walked, and the words shown at each. */
const places = (a: [string, string], b: [string, string], c: [string, string], d: [string, string]) => [a, b, c, d].map(([name, line], i) => ({ at: [0, 0.34, 0.74, 1][i], name, line }));
const PRESS = 'Press a piece to look closer.';
export const ROOMS: Record<string, { dark?: boolean; places: ReturnType<typeof places> }> = {
  WARDROBE: { places: places(['Cloth', 'Feel the air move through it.'], ['Rail', `Walk along the rail. ${PRESS}`], ['Mirror', 'Picture it on.'], ['Bag', 'Folded and ready to go.']) },
  HOME: { places: places(['Morning', 'Light comes in.'], ['Sofa', PRESS], ['Bed', 'Dressed for the night.'], ['Evening', 'Lamps on, feet up.']) },
  KITCHEN: { places: places(['Table', 'Set for no one yet.'], ['Shelf', PRESS], ['Laying', 'A place for each guest.'], ['Dinner', 'Sit down and eat.']) },
  GALLERY: { dark: true, places: places(['Dark', 'Let your eyes settle.'], ['Spotlight', PRESS], ['Frame', 'One worth stopping for.'], ['Lamp', 'And there is light.']) },
  GIFTS: { places: places(['Paper', 'Paper, ribbon and string.'], ['Choosing', PRESS], ['Wrapping', 'Folded and tied.'], ['Your note', 'Add a gift message at checkout.']) },
  SHOWROOM: { places: places(['Entrance', 'Come in and look round.'], ['Stands', PRESS], ['Feature', 'One to start with.'], ['Bag', 'Ready when you are.']) },
};
