import { AiError } from '$lib/ai/errors'
import { m } from '$lib/paraglide/messages.js'

// Why the model could not be asked, said for the Settings page that sets it up. Every feature
// words the same kinds in its own terms; these are for someone deciding what to change.

export function aiFailureText(error: AiError): string {
  switch (error.kind) {
    case 'aborted': return m.settings_ai_err_aborted()
    case 'auth': return m.settings_ai_err_auth()
    // What the service said is passed on: a viewer with a plan needs its sentence to see which account it is about.
    case 'quota': return error.detail ? m.settings_ai_err_quota_said({ detail: error.detail }) : m.settings_ai_err_quota()
    case 'rate': return m.settings_ai_err_rate()
    case 'unset': return m.settings_ai_err_unset()
    case 'endpoint': return m.settings_ai_err_endpoint()
    case 'network': return error.detail === 'timeout' ? m.settings_ai_err_slow() : m.settings_ai_err_unreachable()
    default:
      return error.detail ? m.settings_ai_err_refused({ detail: error.detail })
        : error.status ? m.settings_ai_err_http({ status: error.status }) : m.settings_ai_err_unreadable()
  }
}
