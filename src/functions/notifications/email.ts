import type { EventBridgeEvent } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Liquid } from 'liquidjs';
import { chunk } from 'lodash';
import { parseString } from '@fast-csv/parse';
import mjml2html from 'mjml';
import { ddbDocClient } from '../../../libs/ddbDocClient';
import {
  ADVISORS_TABLE,
  authorizedFirmSenders,
  AWS_REGION,
  CLIENTS_TABLE,
  EMAIL_TEMPLATES_TABLE,
  FORMS_TABLE,
  STORAGE_BUCKET,
  TEMPLATES_TABLE,
} from '../../../libs/config';
import type { MailDataRequired } from '@sendgrid/mail';
import { sendEmail } from '../../libs/sendgrid';

const process = async ({ templateJson, subject, metadata = {}, mergeTags = true }) => {
  const defaultMetadata = {
    ...metadata,
    unsubscribe: '{{unsubscribe}}',
  };

  const mjmlString = EditorCore.toMJML({
    mode: 'production',
    element: templateJson.content,
  });

  const { html } = await mjml2html(mjmlString, {});

  if (!mergeTags) {
    return {
      html,
      subject,
    };
  }

  const engine = new Liquid();
  let tpl = engine.parse(subject);
  const hydratedSubjct = engine.renderSync(tpl, metadata);

  tpl = engine.parse(html);
  const hydratedHtml = engine.renderSync(tpl, defaultMetadata);

  return {
    html: hydratedHtml,
    subject: hydratedSubjct,
  };
};

const s3 = new S3Client({ region: AWS_REGION });

const getAdvisorEmailTemplate = async ({ advisorId, emailType, emailTemplateId }: any) => {
  if (!emailType && !emailTemplateId) {
    return {};
  }

  let subject;
  let templateId = emailTemplateId;
  if (emailType && !templateId) {
    const dbTemplates = await ddbDocClient
      .send(
        new QueryCommand({
          TableName: EMAIL_TEMPLATES_TABLE,
          IndexName: 'advisorId-emailType-index',
          KeyConditionExpression: 'advisorId = :advisorId and emailType = :emailType',
          ExpressionAttributeValues: {
            ':advisorId': advisorId,
            ':emailType': emailType,
          },
        }),
      )
      .then((res) => res.Items || []);

    templateId = dbTemplates[0]?.emailTemplateId;
    subject = dbTemplates[0]?.subject;
    console.log('templateId for advisor %s and emailType %s is %s', advisorId, emailType, templateId);
  } else {
    const dbTemplate = await ddbDocClient
      .send(
        new GetCommand({
          TableName: EMAIL_TEMPLATES_TABLE,
          Key: {
            advisorId,
            emailTemplateId,
          },
        }),
      )
      .then((res) => res.Item);

    subject = dbTemplate?.subject;
  }

  const [json, attachments] = await Promise.all([
    s3
      .send(
        new GetObjectCommand({
          Bucket: STORAGE_BUCKET,
          Key: `advisors/${advisorId}/email-templates/${templateId}.json`,
        }),
      )
      .then((res) => res.Body?.transformToString('utf8'))
      .catch((err) => {
        console.error('error fetching email template from s3', err);
        return null;
      }),
    // attachments
    s3
      .send(
        new ListObjectsV2Command({
          Bucket: STORAGE_BUCKET,
          Prefix: `public/advisors/${advisorId}/email-templates/${templateId}/attachments/`,
        }),
      )
      .then((res) => res.Contents?.map((attachment) => attachment.Key!) || [])
      .then((attachments) => {
        return Promise.all(
          attachments.map((attachment) => {
            return s3
              .send(
                new GetObjectCommand({
                  Bucket: STORAGE_BUCKET,
                  Key: attachment,
                }),
              )
              .then(async (res) => {
                const content = await res.Body?.transformToString('base64');
                return {
                  name: attachment.split('/').pop(),
                  content,
                };
              });
          }),
        );
      }),
  ]);

  console.log(
    'Found email template for advisor %s and emailType/emailTemplateId %s with attachments length %d',
    advisorId,
    emailType || emailTemplateId,
    attachments.length,
  );
  return {
    subject,
    json: json ? JSON.parse(json) : null,
    attachments,
  };
};

const getAllClients = async (firmId: string, advisorId: string, tags: string[], clientIds: string[], userRole: string) => {
  if (!tags?.length && !clientIds?.length) {
    return [];
  }

  const items: any[] = [];

  let ExclusiveStartKey;
  do {
    const params = {
      TableName: CLIENTS_TABLE,
      ExpressionAttributeNames: {
        '#name': 'name',
        '#id': 'id',
      },
      ExpressionAttributeValues: {
        ':s': userRole === 'advisor' ? advisorId : firmId,
      },
      ExclusiveStartKey,
      ProjectionExpression: '#name, email, tags, #id',
    };

    if (userRole === 'advisor') {
      params['IndexName'] = 'advisorId-id-index';
      params['KeyConditionExpression'] = 'advisorId = :s';
    } else {
      params['KeyConditionExpression'] = 'firmId = :s';
    }

    const response = await ddbDocClient.send(new QueryCommand(params));

    ExclusiveStartKey = response.LastEvaluatedKey;

    if (response.Items?.length) {
      console.log('Got response from query', response.Items.length);
      items.push(
        ...response.Items.map((item) => ({
          id: item.id,
          tags: item.tags,
          name: item.name,
          email: item.email?.toLowerCase(),
        })),
      );

      console.log('Total items so far', items.length);
    }
  } while (ExclusiveStartKey);

  if (tags?.map((t) => t.toLowerCase()).includes('all')) {
    return items;
  }

  // return all clients who match either the tags or the clientIds
  return items.filter((item) => {
    if (clientIds?.includes(item.id)) {
      return true;
    }

    if (tags?.length) {
      return tags.some((tag) => (item.tags || []).includes(tag));
    }

    return false;
  });
};

const readCsv = async (csvPath: string) => {
  if (!csvPath) {
    return [];
  }

  const csv = await s3
    .send(
      new GetObjectCommand({
        Bucket: STORAGE_BUCKET,
        Key: csvPath,
      }),
    )
    .then((res) => res.Body?.transformToString('utf8'))
    .catch((err) => {
      console.error('error fetching csv from s3', err);
      return null;
    });

  const entries: any[] = await new Promise((resolve) => {
    const json: any[] = [];
    parseString(csv!, { headers: (headers) => headers.map((h) => h?.trim()), ignoreEmpty: true })
      .on('data', (row) => {
        json.push({ name: row.name, email: row.email?.toLowerCase() });
      })
      .on('end', (rowCount: number) => {
        console.log(`Parsed ${rowCount} rows`);
        resolve(json);
      });
  });

  return entries;
};

export const sendEmailAsync = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  console.log('sendEmailAsync %o', event);

  const {
    firmId,
    advisorId,
    emailType,
    emailTemplateId,
    subject: upstreamSubject,
    sender,
    receiver,
    cc,
    metadata,
    clients,
    tags,
    csvPath,
    emails = [],
    role,
    isMultiple = false,
  } = event.detail;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const authorizedFirm = authorizedFirmSenders[firmId] || {};

  const { json, subject: rawSubject, attachments } = await getAdvisorEmailTemplate({ advisorId, emailType, emailTemplateId });

  if (!json) {
    console.error('email template not found for advisor %s', advisorId);
    return;
  }

  if (isMultiple) {
    const [clientList, csvList] = await Promise.all([getAllClients(firmId, advisorId, tags, clients, role), readCsv(csvPath)]);

    // merge the two lists and remove duplicates based on email, and remove entries with empty email
    // structure: { name: 'John Doe', email: 'asd@asd.com' }
    const mergedList = [
      ...clientList,
      ...csvList,
      ...emails.map((e) => ({
        email: e.toLowerCase(),
      })),
    ].filter((item, index, self) => {
      return item.email && self.findIndex((t) => t.email === item.email) === index;
    });

    console.log('Total clients to send email to', mergedList.length);

    // create batches of 1000 emails using lodash chunk
    const batches = chunk(mergedList, 1000);

    const { html, subject } = await process({ templateJson: json, metadata: {}, mergeTags: false, subject: rawSubject });

    for (const batch of batches) {
      console.log('sending batch of %d emails', batch.length);
      const personalizations = batch.map((client) => {
        return {
          to: [{ name: client.name, email: client.email }],
          substitutions: {
            name: client.name,
            email: client.email,
            firstName: client.name?.split(' ')?.[0],
            'advisor.name': sender?.name,
            'advisor.email': sender?.email,
            'sender.name': sender?.name,
            'sender.email': sender?.email,
          },
        };
      });

      const payload: MailDataRequired = {
        from: `${sender?.name || authorizedFirm.name || 'Finpace'} <${authorizedFirm.email || 'tech@finpace.com'}>`,
        personalizations,
        subject,
        content: [
          {
            type: 'text/html',
            value: html,
          },
        ],
      };

      if (attachments?.length) {
        payload.attachments = attachments.map((attachment) => ({
          content: attachment.content!,
          filename: attachment.name!,
          type: 'application/pdf',
          disposition: 'attachment',
        }));
      }

      await sendEmail(payload);
    }

    return;
  }

  const { html, subject } = await process({ templateJson: json, metadata, subject: upstreamSubject || rawSubject });

  const msg: MailDataRequired = {
    from: `${sender?.name || authorizedFirm.name || 'Finpace'} <${authorizedFirm.email || 'tech@finpace.com'}>`,
    to: `${receiver.name} <${receiver.email}>`,
    subject,
    html,
    cc,
  };

  if (attachments?.length) {
    msg.attachments = attachments.map((attachment) => ({
      content: attachment.content!,
      filename: attachment.name!,
      type: 'application/pdf',
      disposition: 'attachment',
    }));
  }

  await sendEmail(msg);
};

export const sendEmailSync = async ({ advisorId, emailType, emailTemplateId, msg, metadata = {} }: any) => {
  const { json, subject: rawSubject, attachments } = await getAdvisorEmailTemplate({ advisorId, emailType, emailTemplateId });

  if (!json) {
    console.error('email template not found for advisor %s and emailType %s', advisorId, emailType || emailTemplateId);
    return;
  }

  const { html, subject } = await process({ templateJson: json, metadata, subject: rawSubject });

  msg.html = msg.html || html;
  msg.subject = msg.subject || subject;

  if (attachments?.length) {
    msg.attachments = msg.attachments || [];
    msg.attachments.push(
      ...attachments.map((attachment) => ({
        content: attachment.content!,
        filename: attachment.name!,
        type: 'application/pdf',
        disposition: 'attachment',
      })),
    );
  }

  await sendEmail(msg);
};

export const processCompletedForm = async (event: EventBridgeEvent<string, Record<string, any>>) => {
  const { formId, firmId, advisorId, clientId, templateId } = event.detail;

  const template = await ddbDocClient
    .send(
      new GetCommand({
        TableName: TEMPLATES_TABLE,
        Key: {
          firmId,
          id: templateId,
        },
      }),
    )
    .then((res) => res.Item);

  if (!template) {
    console.error('template not found for firm %s and templateId %s', firmId, templateId);
    return;
  }

  const { emailToClientOnFormCompletion } = template;

  if (!emailToClientOnFormCompletion || emailToClientOnFormCompletion === 'none') {
    return;
  }

  const {
    json,
    subject: rawSubject,
    attachments,
  } = await getAdvisorEmailTemplate({ advisorId, emailTemplateId: emailToClientOnFormCompletion });

  if (!json) {
    console.error('email template not found for advisor %s and emailTemplateId %s', advisorId, emailToClientOnFormCompletion);
    return;
  }

  const [form, advisor, client] = await Promise.all([
    ddbDocClient
      .send(
        new GetCommand({
          TableName: FORMS_TABLE,
          Key: { firmId, id: formId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: ADVISORS_TABLE,
          Key: { firmId, id: advisorId },
        }),
      )
      .then((res) => res.Item),
    ddbDocClient
      .send(
        new GetCommand({
          TableName: CLIENTS_TABLE,
          Key: { firmId, id: clientId },
        }),
      )
      .then((res) => res.Item),
  ]);

  if (!form || !advisor || !client) {
    console.error('form, advisor or client not found for firm %s and formId %s', firmId, formId);
    return;
  }

  const submission = form?.submission?.[`${templateId}::0`] || {};

  const { html, subject } = await process({ templateJson: json, metadata: { ...submission, client, advisor }, subject: rawSubject });

  const authorizedFirm = authorizedFirmSenders[firmId] || {};

  const msg: MailDataRequired = {
    from: `${advisor?.name || ''} <${authorizedFirm.email || 'tech@finpace.com'}>`,
    to: {
      name: client.name,
      email: client.email,
    },
    subject,
    html,
  };

  if (attachments?.length) {
    msg.attachments = attachments.map((attachment) => ({
      content: attachment.content!,
      filename: attachment.name!,
      type: 'application/pdf',
      disposition: 'attachment',
    }));
  }

  await sendEmail(msg);
};
