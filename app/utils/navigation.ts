let backNow = false
let backNext = false

/** Whether the page that is opening was reached with the browser's back or forward button. */
export const wentBack = () => backNow

export const noteHistoryMove = () => { backNext = true }
export const noteNavigation = () => {
  backNow = backNext
  backNext = false
}
