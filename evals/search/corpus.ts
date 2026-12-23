/** Self-written texts in the style of pages people keep, with queries that avoid their words. */
export const pages: { title: string; text: string; topic: string }[] = [
  {
    topic: 'baking',
    title: 'Sourdough for beginners',
    text: 'Feed your starter flour and water twice a day until it doubles. Mix the dough, let it ferment overnight in the fridge, then bake in a hot cast iron pot with the lid on for twenty minutes.',
  },
  {
    topic: 'baking',
    title: 'Why your loaf is dense',
    text: 'A heavy crumb usually means the yeast was tired or the dough did not rise for long enough. Try a warmer kitchen and wait until the dough springs back slowly when pressed.',
  },
  {
    topic: 'headphones',
    title: 'Sony WH-1000XM6 review',
    text: 'The noise cancelling is the best we have measured on over-ear headphones. Battery life reaches thirty hours, and the headband no longer creaks. They cost 399 euros.',
  },
  {
    topic: 'headphones',
    title: 'Earbuds under 100 euros compared',
    text: 'We tested nine pairs of wireless earbuds on trains and in offices. Two of them silence engine rumble nearly as well as models at three times the price.',
  },
  {
    topic: 'databases',
    title: 'How Postgres chooses an index',
    text: 'The planner estimates the cost of a sequential scan against an index scan using table statistics. If a query returns most of the rows, reading the whole table is cheaper. Run ANALYZE when estimates drift.',
  },
  {
    topic: 'databases',
    title: 'SQLite write-ahead logging',
    text: 'In WAL mode readers do not block the writer. Changes are appended to a separate log and copied into the main database file at a checkpoint.',
  },
  {
    topic: 'travel',
    title: 'Three days in Lisbon',
    text: 'Take tram 28 early, before the crowds. Eat custard tarts in Belem, walk up to the castle at sunset, and leave a day for Sintra. Most museums are closed on Mondays.',
  },
  {
    topic: 'travel',
    title: 'Night trains across Europe',
    text: 'Sleeper services now link Vienna, Paris and Berlin. Book a couchette about two months ahead. You save a hotel night and arrive in the city centre in the morning.',
  },
  {
    topic: 'health',
    title: 'Sleep and memory',
    text: 'People who slept after studying recalled more word pairs the next day. The hippocampus replays recent experience during slow-wave sleep, which appears to move it into long-term storage.',
  },
  {
    topic: 'law',
    title: 'Getting a rental deposit back',
    text: 'Your landlord must return the deposit within the time set by the contract or give an itemised list of deductions. Photograph every room on the day you move out.',
  },
  {
    topic: 'physics',
    title: 'Glass is not a slow liquid',
    text: 'Old cathedral windows are thicker at the bottom because of how panes were made. Glass is an amorphous solid whose atoms are frozen without a crystal lattice.',
  },
  {
    topic: 'garden',
    title: 'Pruning apple trees',
    text: 'Prune in late winter while the tree is dormant. Remove crossing branches first, then open the centre so that light reaches the fruit.',
  },
]

/** `answer` is the title of the page that should come first. Null means that nothing fits. */
export const queries: { query: string; answer: string | null }[] = [
  { query: 'bread comes out too heavy', answer: 'Why your loaf is dense' },
  { query: 'recipe with wild yeast culture', answer: 'Sourdough for beginners' },
  { query: 'quiet over-ear cans for flights', answer: 'Sony WH-1000XM6 review' },
  { query: 'cheap in-ear buds for commuting', answer: 'Earbuds under 100 euros compared' },
  { query: 'why is my SQL slow', answer: 'How Postgres chooses an index' },
  { query: 'concurrent reads in an embedded database', answer: 'SQLite write-ahead logging' },
  { query: 'portugal city trip', answer: 'Three days in Lisbon' },
  { query: 'overnight rail journey', answer: 'Night trains across Europe' },
  { query: 'does napping help you learn', answer: 'Sleep and memory' },
  { query: 'tenant rights when leaving an apartment', answer: 'Getting a rental deposit back' },
  { query: 'do windows flow over centuries', answer: 'Glass is not a slow liquid' },
  { query: 'when to cut back fruit trees', answer: 'Pruning apple trees' },
  // Written after the floors in search.ts were chosen.
  { query: 'getting around europe without flying', answer: 'Night trains across Europe' },
  { query: 'dough will not rise', answer: 'Why your loaf is dense' },
  { query: 'query planner statistics out of date', answer: 'How Postgres chooses an index' },
  { query: 'landlord keeps my money', answer: 'Getting a rental deposit back' },
  { query: 'how the brain stores what you studied', answer: 'Sleep and memory' },
  { query: 'orchard care in january', answer: 'Pruning apple trees' },
  { query: 'chess openings for beginners', answer: null },
  { query: 'how to change a bicycle tyre', answer: null },
  { query: 'football transfer news', answer: null },
  { query: 'crypto exchange fees', answer: null },
  { query: 'violin lessons for children', answer: null },
  { query: 'car insurance claim', answer: null },
]
