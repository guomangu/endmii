"""Contrôles WebKitWebDriver du corpus natif importé, avant et après relance."""
import json


def check(js, click, wait):
    """Vérifier les fiches automatiques sans relancer FFprobe."""

    def expect(expression):
        return wait(lambda: js("return " + expression))

    def category(label):
        position = expect(
            "Array.from(document.querySelectorAll('nav button')).findIndex("
            f"b => b.textContent.trim() === {json.dumps(label)}) + 1"
        )
        click(f"nav button:nth-of-type({position})")
        expect(f"document.querySelector('main h1')?.textContent.trim() === {json.dumps(label)}")

    def rows(filename):
        return expect(
            "Array.from(document.querySelectorAll('.list .row')).flatMap((r,i) => "
            f"r.querySelector('button span')?.textContent.trim() === {json.dumps(filename)}"
            " ? [i+1] : [])"
        )

    def open_row(index):
        click(f".list .row:nth-child({index}) > button:first-child")
        expect("!!document.querySelector('dialog.viewer[open] #detail-title')")

    def close():
        click('.viewer[open] button[aria-label="Fermer"]')
        expect("!document.querySelector('.viewer[open], .viewer video, .viewer audio, #detail-title')")

    for label, filename, tag, duration, codec in (
        ("Vidéos", "film.webm", "video", 7, "vp8"),
        ("Musique", "son.wav", "audio", 5, "pcm_s16le"),
    ):
        category(label)
        index = rows(filename)[0]
        click(f".list .row:nth-child({index}) .metadata-open")
        expect("!!document.querySelector('#metadata-dialog[open] #metadata-probe')")
        present = """Array.from(document.querySelectorAll('#metadata-dialog summary'))
            .some(s => s.textContent.includes('FFprobe'))"""
        expect(present)
        expect(f"""Array.from(document.querySelectorAll('#metadata-dialog dd'))
            .some(d => d.textContent.toLowerCase().includes('{codec}'))""")
        click("#metadata-close")
        expect("!document.querySelector('#metadata-dialog[open]')")
        open_row(index)
        node = f"document.querySelector('.viewer[open] {tag}')"
        expect(f"Math.abs({node}?.duration - {duration}) < 0.25")
        if tag == "video":
            expect(f"{node}.controls && {node}.videoWidth === 480 && {node}.videoHeight === 270")
            js(f"{node}.currentTime = 2")
        else:
            expect("!!document.querySelector('.audio-progress input:enabled')")
            js("""const slider = document.querySelector('.audio-progress input');
                slider.value = '2';
                slider.dispatchEvent(new Event('input', {bubbles:true}));""")
        expect(f"!{node}.error && !{node}.seeking && Math.abs({node}.currentTime - 2) < 0.25")
        close()

    category("Images")
    open_row(rows("photo.png")[0])
    expect("""Array.from(document.querySelectorAll('.viewer img'))
        .some(img => img.complete && img.naturalWidth === 320 && img.naturalHeight === 240)""")
    close()

    category("Documents")
    open_row(rows("fiche.pdf")[0])
    for step, page in enumerate((1, 2, 1)):
        expect(f"""document.querySelector('.pagination span')?.textContent === '{page} / 2'
            && document.querySelector('.pdf-page img[alt="Page {page}"]')?.naturalWidth > 0""")
        expect(f"!!document.querySelector('.pagination button:nth-of-type({page}):disabled')")
        if page == 1 and js("return document.querySelector('.pagination button:last-child').disabled"):
            raise AssertionError("Page suivante indisponible")
        if page == 2:
            click(".pagination button:first-child")
        elif step == 0:
            click(".pagination button:last-child")
    close()

    documents = set()
    for index in rows("lecture.txt"):
        open_row(index)
        documents.add(expect("document.querySelector('.viewer pre')?.textContent"))
        if js("return !!document.querySelector('.viewer pre *')"):
            raise AssertionError("Le lecteur a interprété du balisage")
        close()
    if documents != {"Lecture GUUU <b>texte</b>", "Autre document"}:
        raise AssertionError("Les deux documents homonymes ne sont pas restitués fidèlement")
    category("Mes fichiers")
