/** UI text used by the review cards and the review bar. Pass your own to translate. */
export interface ReviewLabels {
  accept: string
  reject: string
  acceptTitle?: string
  rejectTitle?: string
  acceptAll: string
  rejectAll: string
  previous: string
  next: string
  pending(n: number): string
  readOnlyHint: string
  region: string
}

export const defaultLabels: ReviewLabels = {
  accept: 'Accept',
  reject: 'Reject',
  acceptTitle: 'Accept this edit and update the document',
  rejectTitle: 'Reject this edit and leave the document unchanged',
  acceptAll: 'Accept all',
  rejectAll: 'Reject all',
  previous: 'Previous',
  next: 'Next',
  pending: (n) => `${n} pending edit${n === 1 ? '' : 's'}`,
  readOnlyHint: 'Document is read-only while reviewing',
  region: 'Pending edits',
}
