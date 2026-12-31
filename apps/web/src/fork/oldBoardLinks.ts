/** Bots linked Board items as `[ask](t3-board://<desk>/<item id>)`. Old messages show the label. */
export const isOldBoardLink = (href: string) => href.startsWith("t3-board://");
