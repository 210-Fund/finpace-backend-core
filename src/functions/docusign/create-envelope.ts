import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { Integrations } from '../../models/integrations';
import { getUserInfo } from '../../../libs/utils';
import { DocusignCred } from '../../models/docusign';
import genericConfig from '../../docusign/bitsy.default.json';
import { createEnvelope } from '../../docusign';
import { createFinpaceEnvelope } from '../../docusign/finpace';
import { sendSigningEmailtoNextRecipientForDocubuild } from './create-envelope-v2';
import { AWS_REGION, ENVELOPES_TABLE, FIRM_INTEGRATIONS_TABLE, STAGE, STORAGE_BUCKET, TEMPLATES_TABLE } from '../../../libs/config';
import { notify, ChangeLevel, postEnvelopeProcessingEvent } from '../../../libs/pub';

const bitsyConfig = genericConfig[STAGE as string];

const s3 = new S3Client({
  region: AWS_REGION,
});

const deleteAdvisorDocs = async (payload) => {
  const { advisorDocs } = payload;
  if (!advisorDocs?.length) {
    return;
  }

  console.time('deleting advisor docs');
  await Promise.all(
    advisorDocs.map((doc) =>
      s3
        .send(
          new DeleteObjectCommand({
            Bucket: STORAGE_BUCKET as string,
            Key: `public/${doc.link}`,
          }),
        )
        .catch((err) => {
          console.error(`Could not delete advisor doc - ${doc.link}`, err);
        }),
    ),
  );

  console.timeEnd('deleting advisor docs');
};

export const handler: APIGatewayProxyHandler = async (event, context): Promise<APIGatewayProxyResult> => {
  try {
    const reqUser = await getUserInfo(event);
    const firmId = reqUser['custom:firmId'];
    const payload = JSON.parse(event.body as string);

    payload.firm.id = firmId;
    payload.advisor.id = payload.advisor.id || reqUser['sub'];

    const { templateId, deliveryMethod, client, advisor, preview, firm, disclosureDocs, formId, compositeTemplates, formTitle } = payload;

    if (!preview && !['email', 'embedded'].includes(deliveryMethod)) {
      return sendError(400, { error: 'deliveryMethod should be either email or embedded.' });
    }

    if (!payload.client.id) {
      return sendError(400, { error: 'client.id should be present.' });
    }

    if (preview) {
      payload.deliveryMethod = 'email';
    }

    if (!compositeTemplates?.length) {
      return sendError(400, { error: 'compositeTemplates should be present.' });
    }

    const compositeTemplatePromises: any[] = [];

    // TODO: might be some room for perf improvements,
    // if there are multiple templates with same id, we can fetch them only once
    for (const compositeTemplate of compositeTemplates) {
      compositeTemplatePromises.push(
        ddbDocClient
          .send(new GetCommand({ TableName: TEMPLATES_TABLE as string, Key: { firmId: firmId, id: compositeTemplate.templateId } }))
          .then((res) => ({
            ...res.Item,
            templateId: compositeTemplate.templateId,
            signers: res.Item?.signers || compositeTemplate.signers,
          })),
      );
    }

    const compositeTemplatesWithDetails = await Promise.all(compositeTemplatePromises);

    for (let i = 0; i < compositeTemplatesWithDetails.length; i++) {
      compositeTemplates[i] = {
        ...compositeTemplates[i],
        ...compositeTemplatesWithDetails[i],
      };
    }

    // useDocusign is true if each template has useDocusign as true or undefined, but not false
    const useDocusign = compositeTemplates.every((template) => template.useDocusign !== false);
    if (!useDocusign && compositeTemplates.length > 1) {
      return sendError(400, { error: 'Multiple templates are not supported when useDocusign is false for any of the template.' });
    }

    // isDocGen is true if any of the template has isDocGen as true
    const isDocGen = compositeTemplates.some((template) => template.isDocGen);
    if (isDocGen && compositeTemplates.length > 1) {
      return sendError(400, { error: 'Multiple templates are not supported when isDocGen is true for any of the template.' });
    }

    const { dsTemplateType, includeDisclosures, sendDisclosuresWhen, title } = compositeTemplates[0];

    if (includeDisclosures && !disclosureDocs?.length) {
      return sendError(400, { error: 'Please provide disclosureDocs.' });
    }

    let finalTitle = formTitle;

    if (!finalTitle) {
      finalTitle = title;
      const totalCompositeTemplates = compositeTemplates.length;
      if (totalCompositeTemplates > 1) {
        finalTitle = `${title} and ${totalCompositeTemplates - 1} others`;
      }
    }

    compositeTemplates[0].title = finalTitle;

    let credentials: DocusignCred = {
      accountId: bitsyConfig.accountId,
      rsaKey: bitsyConfig.rsaKey,
      clientId: bitsyConfig.clientId,
      impersonatedUserGuid: bitsyConfig.impersonatedUserGuid,
      brandId: bitsyConfig.defaultBrandId,
      basePath: bitsyConfig.basePath,
    };

    if (useDocusign && dsTemplateType === 'firm') {
      const docusignIntegration = await ddbDocClient
        .send(new GetCommand({ TableName: FIRM_INTEGRATIONS_TABLE as string, Key: { firmId, id: Integrations.docusign } }))
        .then((res) => res['Item']);

      if (!docusignIntegration) {
        console.error('Template type is firm but integration not found');
        return sendError(400, { error: 'Template type is firm but integration not found.' });
      }

      const { accountId, rsaKey, clientId, impersonatedUserGuid, brandId, basePath } = docusignIntegration;
      console.info('Found firm integration...');

      credentials = {
        accountId,
        rsaKey,
        clientId,
        impersonatedUserGuid,
        brandId,
        basePath,
      };
    }

    const { envelope, recipients } = useDocusign
      ? await createEnvelope(credentials, compositeTemplates[0], payload)
      : await createFinpaceEnvelope(compositeTemplates[0], payload);
    const now = new Date().toISOString();
    const item = {
      firmId,
      formId,
      useDocusign,
      id: envelope.envelopeId,
      clientId: client.id,
      advisorId: advisor.id,
      status: envelope.status,
      recipients,
      createdAt: now,
      sentAt: preview ? undefined : now,
      deliveryMethod: payload.deliveryMethod,
      templateId: templateId || compositeTemplates?.[0]?.templateId,
      templateType: dsTemplateType,
      client: {
        name: client.name,
        email: client.email,
        id: client.id,
        cognitoIdentityId: client.cognitoIdentityId,
      },
      advisor: {
        name: advisor.name,
        email: advisor.email,
        id: advisor.id,
        cognitoIdentityId: advisor.cognitoIdentityId,
      },
      firm: {
        name: firm.name,
        email: firm.email,
        id: firmId,
      },
      disclosureSettings: {
        sendDisclosuresWhen,
        disclosureDocs: includeDisclosures ? disclosureDocs : [],
      },
      previewPayload: preview ? JSON.parse(event.body as string) : undefined,
    };

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { previewPayload, ...restofTheFields } = item;

    const promises: Promise<unknown>[] = [
      ddbDocClient.send(
        new PutCommand({
          TableName: ENVELOPES_TABLE as string,
          Item: item,
        }),
      ),
      deleteAdvisorDocs(payload),
    ];

    if (!preview) {
      promises.push(
        ...[
          notify({
            notificationType: 'ENVELOPE_CREATED',
            payload: { envelope: restofTheFields, templateId, templateTitle: finalTitle },
            firmId,
            changeLevel: ChangeLevel.Client,
            advisorId: advisor.id,
            clientId: client.id,
            sourceFunction: context.functionName,
          }),
          postEnvelopeProcessingEvent({ ...JSON.parse(event.body as string), envelopeId: item.id, firmId }),
        ],
      );

      if (!useDocusign && deliveryMethod === 'email') {
        // send email using sendgrid to the eligible recipients
        promises.push(
          sendSigningEmailtoNextRecipientForDocubuild({
            firmId,
            formTitle: finalTitle,
            envelopeId: item.id,
            advisorId: advisor.id,
            recipients,
            senderName: advisor.name,
            senderEmail: advisor.email,
          }),
        );
      }
    }

    await Promise.all(promises);
    return formatJSONResponse(restofTheFields, event);
  } catch (err) {
    console.error(err);
    return sendError(err?.response?.status || 500, { error: err.response?.body?.message || err.response?.data?.message || err.message });
  }
};
