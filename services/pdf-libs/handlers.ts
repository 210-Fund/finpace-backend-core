import type { S3Handler } from 'aws-lambda';
import { PDFDocument } from 'pdf-lib';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { AnalyzeDocumentCommand, TextractClient } from '@aws-sdk/client-textract';
import { TextractDocument, ApiAnalyzeDocumentResponse } from 'amazon-textract-response-parser';
import { AWS_REGION, STORAGE_BUCKET } from '../../libs/config';

const s3 = new S3Client({ region: AWS_REGION });
const textractClient = new TextractClient({ region: AWS_REGION });

interface TextractBoundingBox {
  Height: number;
  Left: number;
  Top: number;
  Width: number;
}

function transformParentheses(input) {
  // Handle empty or invalid input
  if (!input || typeof input !== 'string') {
    return '';
  }

  let result = input.trim();

  // Count opening and closing parentheses
  const openCount = (result.match(/\(/g) || []).length;
  const closeCount = (result.match(/\)/g) || []).length;

  // If there's only one parenthesis, remove it
  if (openCount + closeCount === 1) {
    return result.replace(/[()]/g, '');
  }

  // If there's an incomplete pair, complete it
  if (openCount === 1 && closeCount === 1) {
    return result; // Keep as is since it's a complete pair
  }

  if (closeCount > openCount) {
    const words = result.split(' ');
    for (let i = 0; i < words.length; i++) {
      if (words[i].includes(')')) {
        words[i] = '(' + words[i];
        break;
      }
    }
    result = words.join(' ');
  }

  if (openCount > closeCount) {
    const words = result.split(' ');
    for (let i = words.length - 1; i >= 0; i--) {
      if (words[i].includes('(')) {
        words[i] = words[i] + ')';
        break;
      }
    }
    result = words.join(' ');
  }

  return result;
}

const normalizeKey = (key: string) => {
  if (!key) {
    return key;
  }

  // if key starts or ends with semicolon, colon, double quotes, single quotes, braces, or commas, remove it
  let withoutSpecialChars = key.trim().replace(/^[;:.'",{}]+|[;:.'",{}]+$/g, '');

  withoutSpecialChars = transformParentheses(withoutSpecialChars);

  return withoutSpecialChars.trim();
};

const getExistingTemplateJson = async (firmId: string, templateId: string) => {
  const json = await s3
    .send(
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET as string,
        Key: `firms/${firmId}/templates/${templateId}.json`,
      }),
    )
    .then((res) => res.Body?.transformToString('utf-8'))
    .catch(() => {
      console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`);
      return JSON.stringify({});
    });

  return JSON.parse(json!);
};

export const processDrop: S3Handler = async (event): Promise<void> => {
  console.log('Processing drop event %j', event);

  const bucket = event.Records[0].s3.bucket.name;
  const key = decodeURIComponent(event.Records[0].s3.object.key.replace(/\+/g, ' '));

  // format: public/firms/{firmId}/templates/{templateId}/pdfs/filename_datenow.pdf
  const keys = key.split('/');
  const firmId = keys[2];
  const templateId = keys[4];
  const dateNow = keys[6]?.split('_')?.pop()?.replace('.pdf', '');
  // const filename = keys[6]?.replace(`_${dateNow}`, '');

  if (!firmId || !templateId || !dateNow) {
    console.error('Invalid key format', key);
    return;
  }

  // download the file from s3
  const params = {
    Bucket: bucket,
    Key: key,
  };

  const pdfBuffer = await s3
    .send(new GetObjectCommand(params))
    .then((res) => {
      // convert to blob
      return res.Body?.transformToByteArray();
    })
    .catch((err) => {
      console.error('Error downloading file', err);
    });

  if (!pdfBuffer) {
    console.error('File not found', key);
    return;
  }

  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const pagesCount = pdfDoc.getPageCount();
  const textractPromises: Promise<any>[] = [];
  const pageHeightWidths = {};

  for (let i = 0; i < pagesCount; i++) {
    const newPdf = await PDFDocument.create();
    const [copiedPage] = await newPdf.copyPages(pdfDoc, [i]);
    newPdf.addPage(copiedPage);
    const pageBytes = await newPdf.save();

    const pageHeight = copiedPage.getHeight();
    const pageWidth = copiedPage.getWidth();

    pageHeightWidths[i] = {
      width: pageWidth,
      height: pageHeight,
    };

    textractPromises.push(
      textractClient.send(
        new AnalyzeDocumentCommand({
          Document: {
            Bytes: pageBytes,
          },
          FeatureTypes: ['FORMS'],
        }),
      ),
    );
  }

  console.time(`textract ${firmId} ${templateId}`);
  const responses = await Promise.all(textractPromises);
  console.timeEnd(`textract ${firmId} ${templateId}`);

  const textractBoxes = {};

  const convertTextractBox = (box: TextractBoundingBox, containerWidth: number, containerHeight: number) => {
    if (!box) {
      return {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      };
    }

    return {
      x: box.Left * containerWidth,
      y: box.Top * containerHeight,
      width: box.Width * containerWidth,
      height: box.Height * containerHeight,
    };
  };

  for (let i = 0; i < responses.length; i++) {
    const textractRes = responses[i];
    const doc = new TextractDocument(textractRes as ApiAnalyzeDocumentResponse);
    const fields = doc.form.listFields();

    fields.forEach((f, idx) => {
      let prefix = f.value?.isCheckbox ? 'checkbox' : 'text';

      const contents = f.value?.listContent();

      if (contents && contents.length > 1) {
        console.log('content found in value, skipping...');
        return;
      }

      const fieldKey = normalizeKey(f.key.text);

      if (fieldKey.toLowerCase().includes('signature') || fieldKey.toLowerCase().includes('initial')) {
        prefix = 'signature';
      }

      const newId = `${prefix}-${i + 1}-${idx + 1}`;

      const widthHeight = pageHeightWidths[i];
      const { width: pageWidth, height: pageHeight } = widthHeight;
      const curr = convertTextractBox(f.value?.dict?.Geometry?.BoundingBox as TextractBoundingBox, pageWidth, pageHeight);

      if (prefix !== 'checkbox' && curr.width < 10) {
        curr.width = 70;
      }

      if (prefix !== 'checkbox' && curr.height < 10) {
        curr.height = 10;
      }

      textractBoxes[newId] = {
        id: newId,
        type: prefix,
        fieldKey,
        label: prefix,
        overlay: {
          x: curr.x,
          y: curr.y,
          width: curr.width,
          height: curr.height,
          page: i + 1,
        },
      };

      if (prefix === 'signature') {
        textractBoxes[newId].custom = {
          signer: 'client_1',
        };
      }
    });
  }

  const existingTemplateJson = await getExistingTemplateJson(firmId, templateId);

  const updatedTemplateJson = {
    ...existingTemplateJson,
    pdfFormSchema: {
      components: textractBoxes,
    },
  };

  const uploadParams = {
    Bucket: STORAGE_BUCKET,
    Key: `firms/${firmId}/templates/${templateId}.json`,
    Body: JSON.stringify(updatedTemplateJson),
    ContentType: 'application/json',
  };

  await s3.send(new PutObjectCommand(uploadParams));
};
