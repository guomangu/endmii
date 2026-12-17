// Fixed byte mode avoids running a variable-cost segmentation search on URLs.
import QR from 'qrcode/lib/core/qrcode.js'

export function drawQR(canvas, url) {
  canvas.width = canvas.height = 0
  if (typeof url !== 'string' || !/^[!-~]{1,2000}$/.test(url)) {
    throw new Error('Lien incompatible avec le QR code.')
  }
  const { modules } = QR.create([{ data: url, mode: 'byte' }], { errorCorrectionLevel: 'M' })
  const margin = 4
  const side = modules.size + margin * 2
  const pitch = Math.max(4, Math.ceil(512 / side))
  canvas.width = canvas.height = side * pitch
  const context = canvas.getContext('2d', {alpha:false})
  if (!context) throw new Error('Affichage du QR code indisponible.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000'
  for (let row=0; row<modules.size; row++) {
    for (let column=0; column<modules.size; column++) {
      if (modules.get(row,column)) context.fillRect((column+margin)*pitch,(row+margin)*pitch,pitch,pitch)
    }
  }
}
