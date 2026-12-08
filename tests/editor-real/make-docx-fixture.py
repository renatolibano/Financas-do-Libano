# Gera um DOCX "tipo Word" com os recursos que o importador precisa preservar (estilos, listas, tabela mesclada, imagem, notas,
# comentários, alterações, sumário, seções/colunas, cabeçalho/rodapé com campo de página). Uso: python3 make-docx-fixture.py saida.docx
import zipfile, base64, sys
out = sys.argv[1] if len(sys.argv) > 1 else "fixtures/complexo.docx"
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
def run(t, rpr=""): return f'<w:r>{"<w:rPr>"+rpr+"</w:rPr>" if rpr else ""}<w:t xml:space="preserve">{t}</w:t></w:r>'
def para(inner, ppr=""): return f'<w:p>{"<w:pPr>"+ppr+"</w:pPr>" if ppr else ""}{inner}</w:p>'
def cell(inner, tcpr=""): return f'<w:tc><w:tcPr>{tcpr}</w:tcPr>{inner}</w:tc>'
body = ""
body += para(run("Relatório Anual"), '<w:pStyle w:val="Title"/>')
body += para('<w:bookmarkStart w:id="1" w:name="_Toc100"/>' + run("Introdução") + '<w:bookmarkEnd w:id="1"/>', '<w:pStyle w:val="Heading1"/>')
body += para(run("Texto normal com ") + run("negrito", "<w:b/>") + run(", ") + run("itálico", "<w:i/>") + run(", ") + run("sublinhado", '<w:u w:val="single"/>') + run(", ") + run("vermelho 16pt", '<w:color w:val="FF0000"/><w:sz w:val="32"/>') + run(" e ") + run("realce", '<w:highlight w:val="yellow"/>') + run(" ") +
             '<w:hyperlink r:id="rIdLink">' + run("link externo", '<w:color w:val="0563C1"/><w:u w:val="single"/>') + '</w:hyperlink>' +
             '<w:r><w:footnoteReference w:id="2"/></w:r>', '<w:jc w:val="both"/><w:spacing w:before="120" w:after="240" w:line="360" w:lineRule="auto"/><w:ind w:left="720" w:firstLine="360"/>')
body += para(run("Parágrafo com comentário: ") + '<w:commentRangeStart w:id="5"/>' + run("trecho comentado") + '<w:commentRangeEnd w:id="5"/>' + '<w:r><w:commentReference w:id="5"/></w:r>' + '<w:ins w:id="9" w:author="Ana" w:date="2026-01-01T00:00:00Z">' + run(" inserido") + '</w:ins><w:del w:id="10" w:author="Ana" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve"> removido</w:delText></w:r></w:del>')
for t, lv in [("Item um", 0), ("Item dois", 0), ("Sub-item", 1), ("Item três", 0)]:
    body += para(run(t), f'<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="{lv}"/><w:numId w:val="1"/></w:numPr>')
for t in ["Marcador A", "Marcador B"]:
    body += para(run(t), '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>')
body += para(run("Antes da quebra") + '<w:r><w:br w:type="page"/></w:r>' + run("Depois da quebra"))
# tabela com cabeçalho, gridSpan, vMerge e sombreamento
tbl = '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>'
tbl += '<w:tr><w:trPr><w:tblHeader/></w:trPr>' + cell(para(run("Col A", "<w:b/>")), '<w:tcW w:w="3000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>') + cell(para(run("Col B", "<w:b/>")), '<w:tcW w:w="3000" w:type="dxa"/>') + cell(para(run("Col C", "<w:b/>")), '<w:tcW w:w="3000" w:type="dxa"/>') + '</w:tr>'
tbl += '<w:tr>' + cell(para(run("mescla vertical")), '<w:vMerge w:val="restart"/>') + cell(para(run("x1")) + para(run("x2 outra linha"))) + cell(para(run("y"))) + '</w:tr>'
tbl += '<w:tr>' + cell(para(""), '<w:vMerge/>') + cell(para(run("mescla horizontal")), '<w:gridSpan w:val="2"/>') + '</w:tr></w:tbl>'
body += tbl + para("")
body += para('<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1905000" cy="952500"/><wp:docPr id="1" name="Img" descr="Imagem de teste"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>', '<w:jc w:val="center"/>')
# sumário
body += para('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' + '<w:hyperlink w:anchor="_Toc100">' + run("Introdução") + '<w:r><w:tab/></w:r>' + run("1") + '</w:hyperlink>', '<w:pStyle w:val="TOC1"/>')
body += para('<w:r><w:fldChar w:fldCharType="end"/></w:r>')
# seção com 2 colunas
body += para(run("Texto em duas colunas: " + "palavra " * 60), '<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:num="2" w:space="708"/></w:sectPr>')
body += para(run("Última seção, uma coluna."))
body += '<w:sectPr><w:headerReference w:type="default" r:id="rIdHdr"/><w:footerReference w:type="default" r:id="rIdFtr"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>'
document = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{body}</w:body></w:document>'
styles = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="80"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="2F5496"/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="000000"/><w:left w:val="single" w:sz="4" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:color="000000"/><w:right w:val="single" w:sz="4" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:color="000000"/></w:tblBorders></w:tblPr></w:style>
</w:styles>'''
numbering = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}>
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>'''
footnotes = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes {W}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>{run(" Texto da nota de rodapé.")}</w:p></w:footnote></w:footnotes>'
comments = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments {W}><w:comment w:id="5" w:author="Bia" w:date="2026-01-01T00:00:00Z"><w:p>{run("Rever este trecho.")}</w:p></w:comment></w:comments>'
header = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr {W}>{para(run("Relatório Confidencial"), "<w:jc w:val=\"right\"/>")}</w:hdr>'
footer = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr {W}>{para(run("Página ") + chr(60)+"w:fldSimple w:instr=\" PAGE \">"+run("1")+chr(60)+"/w:fldSimple>" + run(" de ") + chr(60)+"w:fldSimple w:instr=\" NUMPAGES \">"+run("3")+chr(60)+"/w:fldSimple>", "<w:jc w:val=\"center\"/>")}</w:ftr>'
rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{t}" Target="{g}"{" TargetMode=\"External\"" if ext else ""}/>' for i, t, g, ext in [
    ("rIdStyles", "styles", "styles.xml", 0), ("rIdNum", "numbering", "numbering.xml", 0), ("rIdFn", "footnotes", "footnotes.xml", 0), ("rIdCm", "comments", "comments.xml", 0),
    ("rIdHdr", "header", "header1.xml", 0), ("rIdFtr", "footer", "footer1.xml", 0), ("rIdImg", "image", "media/image1.png", 0), ("rIdLink", "hyperlink", "https://example.com/", 1)]) + '</Relationships>'
ct = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
root = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", ct); z.writestr("_rels/.rels", root); z.writestr("word/document.xml", document); z.writestr("word/styles.xml", styles)
    z.writestr("word/numbering.xml", numbering); z.writestr("word/footnotes.xml", footnotes); z.writestr("word/comments.xml", comments)
    z.writestr("word/header1.xml", header); z.writestr("word/footer1.xml", footer); z.writestr("word/_rels/document.xml.rels", rels); z.writestr("word/media/image1.png", PNG)
print("ok", out)
