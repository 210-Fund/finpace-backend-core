import { rgb, StandardFonts } from 'pdf-lib';

export const createDocuSignCertificate = async (pdfDoc, envelope) => {
  const { id, formTitle, completedAt, recipients } = envelope;
  const signers: any[] = Object.values(recipients).filter((r: any) => r.role === 'signer');
  // const carbonCopies: any[] = Object.values(recipients).filter((r: any) => r.role === 'cc');
  const totalPages = pdfDoc.getPages().length;

  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Constants for layout
  const PAGE_HEIGHT = 792;
  const PAGE_WIDTH = 612;
  const MARGIN_TOP = 750;
  const MARGIN_BOTTOM = 50;
  const SIGNER_SECTION_HEIGHT = 150; // Increased height for each signer section
  const REMAINING_SECTIONS_HEIGHT = 250; // Total height needed for remaining sections

  // Helper function to create new page
  const addNewPage = () => {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    return page;
  };

  // Helper function for drawing section headers with grey background
  const drawSectionHeader = (page, text, yPosition) => {
    page.drawRectangle({
      x: 30,
      y: yPosition - 5,
      width: 552,
      height: 20,
      color: rgb(0.9, 0.9, 0.9),
    });
    page.drawText(text, {
      x: 35,
      y: yPosition,
      size: 11,
      font: helveticaBold,
    });
  };

  // Helper function to embed base64 signature (same as before)
  async function embedSignature(page, base64Data, x, y, width = 100, height = 40) {
    try {
      const base64Image = base64Data.replace(/^data:image\/(png|jpg|jpeg|gif);base64,/, '');
      const imageBytes = Buffer.from(base64Image, 'base64');
      let image;
      try {
        image = await pdfDoc.embedPng(imageBytes);
      } catch {
        try {
          image = await pdfDoc.embedJpg(imageBytes);
        } catch (e) {
          console.error('Error embedding image:', e);
          return null;
        }
      }

      const aspectRatio = image.width / image.height;
      const finalHeight = height;
      const finalWidth = height * aspectRatio;

      page.drawImage(image, {
        x,
        y,
        width: finalWidth,
        height: finalHeight,
      });

      return { width: finalWidth, height: finalHeight };
    } catch (error) {
      console.error('Error processing signature image:', error);
      return null;
    }
  }

  // Create first page and draw header content
  let currentPage = addNewPage();
  let currentY = MARGIN_TOP;

  // Draw DocuSign logo
  currentPage.drawText('Finpace Sign', {
    x: 480,
    y: currentY,
    size: 14,
    font: helveticaBold,
  });

  // Certificate Header
  currentY -= 20;
  drawSectionHeader(currentPage, 'Certificate Of Completion', currentY);

  // Draw header content (same as before)
  currentY -= 30;

  // Left column data
  const leftColumnData = [
    [`Envelope Id: ${id}`, currentY],
    [`Subject: ${formTitle}`, currentY - 15],
    ['Source Envelope:', currentY - 30],
    [`Document Pages: ${totalPages}`, currentY - 45],
    ['Certificate Pages: 2', currentY - 60],
    ['Unique Signatures: ' + signers.length, currentY - 75],
    ['AutoNav: Enabled', currentY - 90],
    ['EnvelopeId Stamping: Enabled', currentY - 105],
    ['Time Zone: (EST) New York, USA', currentY - 120],
  ];

  // Right column data
  const when = new Date(completedAt).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const rightColumnData = [
    ['Status: Completed', currentY],
    [when, currentY - 15],
    ['Envelope Originator:', currentY - 30],
    ['Finpace', currentY - 45],
    ['106 GORE RD SW', currentY - 60],
    ['2nd Floor, Finpace', currentY - 75],
    ['Knoxville, TN 37919-6317', currentY - 90],
    ['tech@finpace.com', currentY - 105],
    ['IP Address: 3.239.14.172', currentY - 120],
  ];

  // Draw columns
  leftColumnData.forEach(([text, y]) => {
    currentPage.drawText(text, {
      x: 35,
      y,
      size: 10,
      font: helvetica,
    });
  });

  rightColumnData.forEach(([text, y]) => {
    currentPage.drawText(text, {
      x: 350,
      y,
      size: 10,
      font: helvetica,
    });
  });

  // Update currentY after header content
  currentY -= 150;

  // Record Tracking section
  drawSectionHeader(currentPage, 'Record Tracking', currentY);
  currentY -= 30;

  // Draw Record Tracking content
  currentPage.drawText('Status: Original', {
    x: 35,
    y: currentY,
    size: 10,
    font: helvetica,
  });

  currentPage.drawText(when, {
    x: 35,
    y: currentY - 15,
    size: 10,
    font: helvetica,
  });

  currentPage.drawText('Holder: Finpace', {
    x: 250,
    y: currentY,
    size: 10,
    font: helvetica,
  });

  currentPage.drawText('tech@finpace.com', {
    x: 250,
    y: currentY - 15,
    size: 10,
    font: helvetica,
  });

  currentPage.drawText('Location: Finpace Sign', {
    x: 450,
    y: currentY,
    size: 10,
    font: helvetica,
  });

  currentY -= 45;

  // Signer Events section
  drawSectionHeader(currentPage, 'Signer Events', currentY);
  currentY -= 30;

  // Process each signer
  for (const signer of signers) {
    // Check if we need a new page
    if (currentY < MARGIN_BOTTOM + SIGNER_SECTION_HEIGHT) {
      currentPage = addNewPage();
      currentY = MARGIN_TOP;
    }

    const signWhen = new Date(signer.signedAt).toLocaleString('en-US', {
      timeZone: 'America/New_York',
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    // Signer details
    const signerDetails = [
      [signer.name, currentY],
      [signer.email, currentY - 15],
      ['Security Level: Email', currentY - 30],
      [signWhen, currentY - 45],
      ['Signature Adoption: Pre-selected Style', currentY - 60],
      ['Using IP Address: ' + signer.sourceIp, currentY - 75],
    ];

    signerDetails.forEach(([text, y]) => {
      currentPage.drawText(text, {
        x: 35,
        y,
        size: 10,
        font: helvetica,
      });
    });

    // Add signer's signature image
    const signImage = signer.signatureBase64 || signer.initialsBase64;
    if (signImage) {
      await embedSignature(currentPage, signImage, 250, currentY - 30, 100, 40);
    }

    // Signer's timestamps
    const timestamps = [
      // ['Sent: 3/20/2024 5:03:31 PM', currentY],
      // ['Viewed: 3/24/2024 8:33:55 PM', currentY - 15],
      // ['Signed: ' + signer.signedAt, currentY - 30],
      ['Signed: ' + signWhen, currentY],
    ];

    timestamps.forEach(([text, y]) => {
      currentPage.drawText(text, {
        x: 400,
        y,
        size: 10,
        font: helvetica,
      });
    });

    // Electronic Record section
    currentPage.drawText('Electronic Record and Signature Disclosure:', {
      x: 35,
      y: currentY - 90,
      size: 10,
      font: helvetica,
    });
    currentPage.drawText('Accepted: ' + signer.signedAt, {
      x: 55,
      y: currentY - 105,
      size: 10,
      font: helvetica,
    });
    currentPage.drawText('ID: c16f2e4d-2640-4a86-beaa-df72bfd9967a', {
      x: 55,
      y: currentY - 120,
      size: 10,
      font: helvetica,
    });

    // Update Y position for next signer with proper spacing
    currentY -= SIGNER_SECTION_HEIGHT;
  }

  // Check if we need a new page for remaining sections
  if (currentY < MARGIN_BOTTOM + REMAINING_SECTIONS_HEIGHT) {
    currentPage = addNewPage();
    currentY = MARGIN_TOP;
  }

  // Remaining section headers with proper spacing
  const sections = [
    'In Person Signer Events',
    'Editor Delivery Events',
    'Agent Delivery Events',
    'Intermediary Delivery Events',
    'Certified Delivery Events',
    'Carbon Copy Events',
  ];

  sections.forEach((section) => {
    drawSectionHeader(currentPage, section, currentY);
    currentY -= 40;
  });

  // Carbon Copy event details
  // currentPage.drawText('Josh Jalinski', {
  //   x: 35,
  //   y: currentY,
  //   size: 10,
  //   font: helvetica,
  // });
  // currentPage.drawText('josh@jalinski.com', {
  //   x: 35,
  //   y: currentY - 15,
  //   size: 10,
  //   font: helvetica,
  // });

  // // Draw "COPIED" status box
  // currentPage.drawRectangle({
  //   x: 250,
  //   y: currentY - 5,
  //   width: 60,
  //   height: 20,
  //   borderWidth: 1,
  //   borderColor: rgb(0, 0, 0),
  //   color: rgb(1, 1, 1),
  // });
  // currentPage.drawText('COPIED', {
  //   x: 255,
  //   y: currentY,
  //   size: 10,
  //   font: helveticaBold,
  // });

  // // Carbon Copy timestamp
  // currentPage.drawText('Sent: 3/25/2024 12:49:50 PM', {
  //   x: 450,
  //   y: currentY,
  //   size: 10,
  //   font: helvetica,
  // });

  return pdfDoc;
};
