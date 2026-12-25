import type { OAuthClientInformationMixed, OAuthClientProvider, OAuthDiscoveryState, OAuthTokens } from '@modelcontextprotocol/client'

/** What an MCP client keeps while a person signs in, in memory. `asked` is the page it would open in a browser. */
export class TestOAuthProvider implements OAuthClientProvider {
  redirectUrl = 'http://localhost:7777/callback'
  clientMetadata = { client_name: 'Test agent', redirect_uris: [this.redirectUrl], application_type: 'native' }
  clientMetadataUrl?: string
  information?: OAuthClientInformationMixed
  saved?: OAuthTokens
  verifier = ''
  discovery?: OAuthDiscoveryState
  asked?: URL
  constructor(clientMetadataUrl?: string) {
    this.clientMetadataUrl = clientMetadataUrl
  }

  state = () => 'some-state'
  clientInformation = () => this.information
  saveClientInformation = (value: OAuthClientInformationMixed) => void (this.information = value)
  tokens = () => this.saved
  saveTokens = (value: OAuthTokens) => void (this.saved = value)
  saveCodeVerifier = (value: string) => void (this.verifier = value)
  codeVerifier = () => this.verifier
  saveDiscoveryState = (value: OAuthDiscoveryState) => void (this.discovery = value)
  discoveryState = () => this.discovery
  redirectToAuthorization = (value: URL) => void (this.asked = value)
}
