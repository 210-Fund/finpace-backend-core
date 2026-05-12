import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { getUserInfo } from '../../../libs/utils';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { downloadDocument, getFieldsAndDsMapping } from '../../docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { DocusignCred } from '../../models/docusign';
import { hydrateRichTextHtmlV2 } from '../../docusign/utils';

chromium.setHeadlessMode = true;
chromium.setGraphicsMode = false;

import {
  FIRM_INTEGRATIONS_TABLE,
  AWS_REGION,
  STAGE,
  ENVELOPES_TABLE,
  FORMS_TABLE,
  TEMPLATES_TABLE,
  STORAGE_BUCKET,
  FIRMS_TABLE,
  ADVISORS_TABLE,
  CLIENTS_TABLE,
} from '../../../libs/config';
import { modifyPdf } from '../../libs/pdfs';
import { PDFDocument } from 'pdf-lib';
import { createDocuSignCertificate } from '../../libs/certificate';
import { mapDocusignError, TERMINAL_ENVELOPE_STATUSES } from './errors';

const bitsyConfig = genericConfig[STAGE as string];

const s3 = new S3Client({ region: AWS_REGION });

const getCompositeName = (data: any) => {
  let compositeName = '';

  if (data.firstName) {
    compositeName = data.firstName;
  }

  if (data.lastName) {
    compositeName += ` ${data.lastName}`;
  }

  if (data.includeSecondInvestor && data.secondInvestor?.firstName) {
    compositeName += ` & ${data.secondInvestor.firstName}`;
    if (data.secondInvestor.lastName) {
      compositeName += ` ${data.secondInvestor.lastName}`;
    }
  }

  return compositeName;
};

export const savePdfForEnvelope = async (
  firmId: string,
  advisorId: string,
  clientId: string,
  formId: string,
  templateId: string,
  envelopeId,
  pdfKey: string,
) => {
  const pdf = await makePdfLib(firmId, advisorId, clientId, formId, templateId, envelopeId);

  await s3.send(
    new PutObjectCommand({
      Bucket: STORAGE_BUCKET,
      Key: pdfKey,
      Body: pdf,
      ContentType: 'application/pdf',
    }),
  );
};

export const makePdfLib = async (
  firmId: string,
  advisorId: string,
  clientId: string,
  formId: string,
  templateId: string,
  envelopeId: string,
) => {
  const [firm, advisor, client, formRes, templateDB, templateS3, envelope] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FIRMS_TABLE as string,
          Key: { id: firmId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: ADVISORS_TABLE as string,
          Key: { firmId, id: advisorId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: CLIENTS_TABLE as string,
          Key: { firmId, id: clientId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FORMS_TABLE as string,
          Key: { firmId, id: formId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: TEMPLATES_TABLE as string,
          Key: { firmId, id: templateId },
        }),
      )
      .then((res) => res.Item),
    getFieldsAndDsMapping(firmId, templateId),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: ENVELOPES_TABLE as string,
          Key: { firmId, id: envelopeId },
        }),
      )
      .then((res) => res.Item),
  ]);

  if (!templateDB) {
    throw new Error(`Template not found for ${templateId} and firmId ${firmId}`);
  }

  if (!envelope) {
    throw new Error(`Envelope not found for ${envelopeId} and firmId ${firmId}`);
  }

  const { pdfFormSchema: pdfFormSchemaS3 } = templateS3;
  const { pdfFormSchema: pdfFormSchemaDB } = templateDB;

  const pdfSrc = `public/${pdfFormSchemaDB?.settings?.src}`;
  const pdfBytes = await s3
    .send(
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: pdfSrc,
      }),
    )
    .then((res) => res.Body?.transformToByteArray());

  const components = pdfFormSchemaS3?.components || [];
  const data = formRes?.submission?.[`${templateId}::0`] || {};

  const finalData = {
    ...client,
    ...data,
    compositeName: getCompositeName(data),
    firm,
    advisor,
    contractDate: new Date(envelope.sentAt).toLocaleString('en-US', {
      timeZone: 'America/New_York',
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
    }),
    // date in the format of MM/DD/YYYY EST timezone
    currentDate: new Date().toLocaleString('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', year: 'numeric' }),
  };

  const filledPdfBytes = await modifyPdf(pdfBytes, Object.values(components), finalData, envelope);
  console.log('generated pdf bytes using pdf-lib');
  return filledPdfBytes;
};

export const downloadPdf = async (firmId: string, formId: string, templateId: string, envelopeId: string): Promise<any> => {
  const envelope = await ddbDocClient
    .send(
      new GetCommand({
        TableName: ENVELOPES_TABLE as string,
        Key: { firmId, id: envelopeId },
      }),
    )
    .then((res) => res.Item!);
  const { recipients, status } = envelope;
  const includeCertificate = status === 'completed';

  const [formRes, templateRes] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FORMS_TABLE as string,
          Key: { firmId, id: formId },
        }),
      )
      .then((res) => res.Item),
    getFieldsAndDsMapping(firmId, templateId),
  ]);

  const { projectJson } = templateRes;
  const data = formRes?.submission?.[`${templateId}::0`] || {};

  const finalHtml = await hydrateRichTextHtmlV2(
    projectJson,
    {
      ...data,
      compositeName: getCompositeName(data),
      contractDate: new Date(envelope.sentAt).toLocaleString('en-US', {
        timeZone: 'America/New_York',
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
      }),
      // date in the format of MM/DD/YYYY EST timezone
      currentDate: new Date().toLocaleString('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', year: 'numeric' }),
    },
    recipients,
  );

  const browser = await puppeteer.launch({
    args: chromium.args,
    defaultViewport: chromium.defaultViewport,
    executablePath: await chromium.executablePath('/var/task/node_modules/@sparticuz/chromium/bin'),
  });

  const page = await browser.newPage();

  await page.setContent(finalHtml);
  const pdf = await page.pdf({
    format: 'A4',
    // printBackground: true,
    // preferCSSPageSize: true,
    margin: { top: 20, right: 20, bottom: 20, left: 20 },
  });
  await browser.close();

  if (!includeCertificate) {
    return pdf;
  }

  const pdfDoc = await PDFDocument.load(pdf);
  await createDocuSignCertificate(pdfDoc, envelope);
  const pdfBytes = await pdfDoc.save();
  return pdfBytes;
};

// Upload the rendered PDF to S3 first, then mint a presigned GET URL.
// Doing these in Promise.all hands the caller a URL that can 404 if the put fails,
// which previously surfaced to the client as DocuSign's generic "failed to load".
const putThenPresign = async (key: string, body: Buffer | Uint8Array, logCtx: Record<string, unknown>): Promise<string> => {
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: key,
        Body: body,
        ContentType: 'application/pdf',
      }),
    );
  } catch (err) {
    console.error('s3.PutObject failed before presign', { ...logCtx, key, err: (err as Error).message });
    throw err;
  }

  try {
    return await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: key,
      }),
      { expiresIn: 60 * 15 },
    );
  } catch (err) {
    console.error('s3.getSignedUrl failed after put', { ...logCtx, key, err: (err as Error).message });
    throw err;
  }
};

export const handler: APIGatewayProxyHandler = async (event): Promise<APIGatewayProxyResult> => {
  const reqUser = await getUserInfo(event);
  const firmId = reqUser['custom:firmId'];
  const { envelopeId, documentId } = event.pathParameters!;
  const logCtx = { fn: 'docusign.download-document', firmId, envelopeId, documentId };

  try {
    const envelope = await ddbDocClient
      .send(
        new GetCommand({
          TableName: ENVELOPES_TABLE as string,
          Key: { firmId, id: envelopeId },
        }),
      )
      .then((res) => res.Item);

    if (!envelope) {
      console.warn('envelope not found in dynamodb', logCtx);
      return sendError(404, { error: 'Envelope does not exist.', errorCode: 'ENVELOPE_NOT_FOUND' });
    }

    if (envelope.status && TERMINAL_ENVELOPE_STATUSES.has(envelope.status) && envelope.status !== 'completed') {
      // Stale links (cancelled / voided / declined / expired) cannot return a current document.
      // Tell the caller explicitly rather than emitting a stale presigned URL.
      console.warn('document requested for non-loadable envelope status', { ...logCtx, status: envelope.status });
      return sendError(410, {
        error: `This envelope is ${envelope.status} and the document is no longer available.`,
        errorCode: 'ENVELOPE_NOT_LOADABLE',
      });
    }

    const { useDocusign = true, templateId, formId, signingEventType, advisor, client } = envelope;

    if (!useDocusign) {
      let pdf;
      if (signingEventType === 'finpaceSign') {
        pdf = await makePdfLib(firmId, advisor.id, client.id, formId, templateId, envelopeId!);
      } else {
        pdf = await downloadPdf(firmId, formId, templateId, envelopeId!);
      }

      const key = `tmp/firms/${firmId}/envelopes/${envelopeId}/${documentId}.pdf`;
      const url = await putThenPresign(key, pdf, logCtx);
      return formatJSONResponse({ url }, event);
    }

    const dbRes = await ddbDocClient.send(
      new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }),
    );

    const docusignIntegration = dbRes['Item'];

    let credentials: DocusignCred = {
      accountId: bitsyConfig.accountId,
      rsaKey: bitsyConfig.rsaKey,
      clientId: bitsyConfig.clientId,
      impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
      basePath: bitsyConfig.basePath,
    };

    if (docusignIntegration) {
      const { accountId, rsaKey, clientId, impersonatedUserGuid, useBitsyDocusignAccount, basePath } = docusignIntegration;
      console.info('docusign integration resolved', { ...logCtx, source: useBitsyDocusignAccount ? 'bitsy' : 'firm' });

      credentials = {
        accountId: useBitsyDocusignAccount ? bitsyConfig.accountId : accountId,
        rsaKey: useBitsyDocusignAccount ? bitsyConfig.rsaKey : rsaKey,
        clientId: useBitsyDocusignAccount ? bitsyConfig.clientId : clientId,
        impersonatedUserGuid: useBitsyDocusignAccount ? bitsyConfig.impersonatedUserGuid : impersonatedUserGuid,
        basePath: useBitsyDocusignAccount ? bitsyConfig.basePath : basePath,
      };
    }

    let bytes;
    try {
      bytes = await downloadDocument(credentials, envelopeId as string, documentId as string);
    } catch (err) {
      const mapped = mapDocusignError(err);
      if (mapped) {
        console.warn('docusign.downloadDocument mapped error', { ...logCtx, errorCode: mapped.payload.errorCode });
        return sendError(mapped.status, mapped.payload);
      }
      throw err;
    }

    const key = `tmp/firms/${firmId}/envelopes/${envelopeId}/${documentId}.pdf`;
    const url = await putThenPresign(key, Buffer.from(bytes, 'binary'), logCtx);
    return formatJSONResponse({ url }, event);
  } catch (e) {
    console.error('Unable to download envelope document', { ...logCtx, err: (e as Error).message });
    return sendError(500, { error: 'Unable to download envelope document.', errorCode: 'DOCUMENT_DOWNLOAD_FAILED' });
  }
};
