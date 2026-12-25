import { noteHistoryMove, noteNavigation } from '~/utils/navigation'

export default defineNuxtPlugin(() => {
  const router = useRouter()
  // Called before the router starts the navigation that belongs to it.
  router.options.history.listen(noteHistoryMove)
  router.beforeEach(noteNavigation)
})
