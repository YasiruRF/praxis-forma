import { ref } from 'vue'

import { appCredentialServices } from '@/app/settings/credentials/app'
import type { CredentialRef } from '@/app/settings/credentials/types'

/** Read by the app when it talks to GitHub (`desktop/src/sync/mod.rs`), and by nothing else. */
const GITHUB_TOKEN: CredentialRef = {
  integrationId: 'github',
  profileId: 'default',
  field: 'token'
}

export const NEW_TOKEN_PAGE =
  'https://github.com/settings/tokens/new?scopes=repo&description=Praxis%20Forma'
export const NEW_REPOSITORY_PAGE = 'https://github.com/new?visibility=private'

export const openFromGitHubDialogOpen = ref(false)

export const keepGitHubToken = (token: string) =>
  appCredentialServices.manager.set(GITHUB_TOKEN, token.trim())

export const clearGitHubToken = () => appCredentialServices.manager.clear(GITHUB_TOKEN)

export const githubTokenStatus = () => appCredentialServices.manager.status(GITHUB_TOKEN)
