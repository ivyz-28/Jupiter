/**
 * Which pages a notebook has left. A page keeps its number for ever, also when
 * others are deleted; what people see is its position among those that are left.
 */
export const pageId = (number) => `page-${number}`;

export const pagesLeft = (count, deleted) =>
  Array.from({ length: count }, (_, i) => i + 1).filter((number) => !deleted.includes(number));

// These also work for a page that isn't left itself. Undefined: there is none.
export const nextPage = (pages, number) => pages.find((other) => other > number);
export const previousPage = (pages, number) => pages.filter((other) => other < number).pop();
export const neighbour = (pages, number) => nextPage(pages, number) ?? previousPage(pages, number);

/** The first page is 1. */
export const positionOf = (pages, number) => pages.filter((other) => other <= number).length;
