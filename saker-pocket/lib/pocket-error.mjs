export class PocketError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message)
    this.name = 'PocketError'
    this.status = status
    this.code = code
    if (details !== undefined) {
      this.details = details
    }
  }
}
