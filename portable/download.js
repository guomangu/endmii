import {notifyTransfer,pulse} from './background.js'

const limit = 256 * 1024 ** 2
function failure(code,message) {
  return Object.assign(new Error(message || {
    rights: 'Accès refusé. Vérifiez vos droits de lecture et la destination.',
    size: 'Taille du fichier incorrecte ou téléchargement incomplet.',
    space: 'Espace insuffisant. Libérez de la place ou changez de destination.',
    network: 'Connexion interrompue. Vérifiez le réseau puis réessayez.',
    io: 'Impossible de lire ou d’enregistrer le fichier. Vérifiez la destination.'
  }[code]),{name:'DownloadError',code})
}

export async function download(session, entry, outside) {
  if (session.access === 'inbox') throw failure('rights')
  session.signal?.throwIfAborted()
  if (session.locked) throw failure('rights')
  if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw failure('size')
  // Downloads started in the file list belong to its account, not the dialog.
  const controller = outside || new AbortController()
  const {signal} = controller
  const task = {cancel:()=>controller.abort()}
  const release = () => notifyTransfer(task,'complete')
  signal.addEventListener('abort',release,{once:true})
  notifyTransfer(task,'running')
  function check() {
    session.fileSignal?.(entry.id)?.throwIfAborted()
    session.signal?.throwIfAborted()
    pulse()
    if (session.locked || signal.aborted) throw new DOMException('Téléchargement interrompu', 'AbortError')
  }
  let writer
  try {
    check()
    const name = entry.name.replace(/[\\/\x00-\x1f]/g, '_')
    if (entry.size > limit) {
      if (typeof window.showSaveFilePicker !== 'function') throw failure('size',window.guuuDirectoryPicker || window.showDirectoryPicker ?
        'Au-delà de 256 Mio, utilisez Sélectionner puis Télécharger dans un dossier depuis le Drive.' :
        'Au-delà de 256 Mio, utilisez un navigateur avec accès aux fichiers, comme Chrome sur ordinateur.')
      const handle = await window.showSaveFilePicker({ suggestedName: name })
      check()
      writer = await handle.createWritable()
      check()
      let size = 0
      for await (const chunk of session.chunks(entry.id,0,{signal})) {
        check()
        size += chunk.length
        if (size > entry.size) throw failure('size')
        await writer.write(chunk)
      }
      check()
      if (size !== entry.size) throw failure('size')
      await writer.close()
      writer = null
    } else {
      let file
      if (!outside) file = await session.read(entry.id)
      else {
        const blocks = []
        let size = 0
        for await (const chunk of session.chunks(entry.id,0,{signal})) {
          check()
          size += chunk.length
          if (size > entry.size) throw failure('size')
          blocks.push(chunk)
        }
        check()
        file = new Blob(blocks)
      }
      check()
      if (file.size !== entry.size) throw failure('size')
      const link = document.createElement('a')
      link.download = name
      const url = URL.createObjectURL(file.slice(0, file.size, 'application/octet-stream'))
      link.href = url
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'DownloadError') throw error
    if (['SecurityError','NotAllowedError'].includes(error?.name) || [401,403].includes(error?.status)) throw failure('rights')
    if (error?.name === 'QuotaExceededError' || error?.code === 'ENOSPC') throw failure('space')
    if (['NetworkError','TimeoutError'].includes(error?.name) || error?.status >= 500 ||
        (error instanceof TypeError && /fetch|network/i.test(error.message))) throw failure('network')
    throw failure('io')
  } finally {
    signal.removeEventListener('abort',release)
    release()
    if (writer) await writer.abort().catch(() => {})
  }
}
