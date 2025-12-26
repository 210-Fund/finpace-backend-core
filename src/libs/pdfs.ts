import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { JSONPath } from 'jsonpath-plus';
import { createDocuSignCertificate } from './certificate';
import { formatInTimeZone } from 'date-fns-tz';

const pdf2htmlexToPdfLib = (overlay, pdfLibPageHeight, zoom = 1) => {
  // Convert 'left' to 'x' by dividing by zoom
  const x = overlay.x / zoom;

  // Convert 'top' to 'y' by adjusting for coordinate origin and scaling, factoring in overlay.height
  const y = pdfLibPageHeight - overlay.y - overlay.height / 2;

  return { x, y };
};

export const modifyPdf = async (pdfBuffer, components, data, envelope) => {
  const { recipients, status } = envelope;
  const includeCertificate = status === 'completed';

  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const helveticaFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const pages = pdfDoc.getPages();

  for (const component of components || []) {
    const overlay = component?.overlay;

    if (!overlay) {
      continue;
    }

    const { page } = overlay;

    if (!page) {
      console.log('Page not found in overlay');
      continue;
    }

    const selectedPage = pages[page - 1];
    if (!selectedPage) {
      console.log(`Page ${page} not found`);
      continue;
    }

    const { height: pageHeight } = selectedPage.getSize();
    const { x, y } = pdf2htmlexToPdfLib(overlay, pageHeight);

    const drawPosition = {
      x,
      y,
    };

    if (component.type === 'text') {
      let val = JSONPath(component.fieldKey, data, undefined, undefined)[0];
      // if val is boolean, return Yes or No
      if (typeof val === 'boolean') {
        val = val ? 'Yes' : 'No';
      }

      if (val) {
        selectedPage.drawText(`${val}`, {
          x: x + 2,
          y: y - 2,
          size: 10,
          font: helveticaFont,
          color: rgb(0, 0, 0),
        });
      }
    } else if (component.type === 'date-signed') {
      const signerRole = component.custom?.signer;
      if (!signerRole) {
        continue;
      }

      const signAt = recipients?.[signerRole]?.signedAt;
      if (!signAt) {
        continue;
      }

      const dateFormat = component.custom?.dateFormat || 'MM/dd/yyyy';
      const formattedDate = formatInTimeZone(new Date(signAt), 'America/New_York', dateFormat);
      selectedPage.drawText(formattedDate, {
        ...drawPosition,
        size: 10,
        font: helveticaOblique,
        color: rgb(0, 0, 0),
      });
    } else if (component.type === 'signature' || component.type === 'initial') {
      const signerRole = component.custom?.signer;
      if (!signerRole) {
        continue;
      }

      const isInitial = component.type === 'initial';
      const sign = recipients?.[signerRole]?.[isInitial ? 'initialsBase64' : 'signatureBase64'];
      if (!sign) {
        continue;
      }

      const signatureImage = await pdfDoc.embedPng(sign);
      selectedPage.drawImage(signatureImage, {
        x: x,
        y: y,
        width: overlay.width,
        height: overlay.height,
      });
    } else if (component.type === 'checkbox') {
      const checkboxValue = JSONPath(component.fieldKey, data, undefined, undefined)[0];
      if (checkboxValue) {
        selectedPage.drawText('x', {
          x: x + 2,
          y: y,
          font: helveticaFont,
          size: 10,
          // color: rgb(0, 0, 0),
        });
      }
    } else if (component.type === 'radio-button') {
      const radioValue = component.custom?.radioButtonValue;
      const radioName = component.fieldKey;
      const finpaceValue = JSONPath(radioName, data, undefined, undefined)[0];

      // Handle boolean to string conversion for comparison
      let normalizedFinpaceValue = finpaceValue;
      let normalizedRadioValue = radioValue;

      if (typeof finpaceValue === 'boolean') {
        normalizedFinpaceValue = finpaceValue.toString();
      }

      if (typeof radioValue === 'boolean') {
        normalizedRadioValue = radioValue.toString();
      }

      if (radioValue && normalizedRadioValue == normalizedFinpaceValue) {
        selectedPage.drawText('x', {
          x: x + 2,
          y: y,
          font: helveticaFont,
          size: 10,
          // color: rgb(0, 0, 0),
        });
      }
    }
  }

  if (includeCertificate) {
    await createDocuSignCertificate(pdfDoc, envelope);
  }

  const pdfBytes = await pdfDoc.save();
  return pdfBytes;
};
