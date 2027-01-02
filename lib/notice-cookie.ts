/** The cookie that records a closed notice, so the server leaves it out of the next page. */
export const noticeCookie = (id: string) => `finance_closed_notice_${id}`
