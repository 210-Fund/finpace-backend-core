import docusign from 'docusign-esign';
import { JSONPath } from 'jsonpath-plus';
import { getBaseUrl, getFrontendBaseUrl } from '../../libs/apiGateway';
import { DocusignCred } from '../models/docusign';
import dsJwtAuth from './auth';
import genericConfig from './bitsy.default.json';
import { getSignerDetails, prefillTabs, assignGwnFundAllocationFields, hydrateRichTextHtml, getRecipientsFromUiSigners } from './utils';
import { isNil } from 'lodash';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { AWS_REGION, STAGE, STORAGE_BUCKET } from '../../libs/config';

const { basePath: defaultBasePath } = genericConfig[STAGE as string];

const s3 = new S3Client({
  region: AWS_REGION,
});

export const getFieldsAndDsMapping = async (firmId: string, templateId: string) => {
  const json = await s3
    .send(new GetObjectCommand({ Bucket: STORAGE_BUCKET as string, Key: `firms/${firmId}/templates/${templateId}.json` }))
    .then((res) => res.Body?.transformToString('utf-8'))
    .catch((err) => {
      console.error(`Could not fetch fields and dsFieldMapping for ${templateId}`, err);
      return JSON.stringify({});
    });

  const { fields = {}, dsFieldMapping = {}, projectJson = {}, signers = {}, pdfFormSchema = {} } = JSON.parse(json!);

  return { fields, dsFieldMapping, projectJson, signers, pdfFormSchema };
};

export const populateDocusignMappingsFromS3 = async (firmId: string, compositeTemplatesWithDetails: any[]): Promise<any> => {
  const compositeTemplatePromises = compositeTemplatesWithDetails.map(({ id }) =>
    s3
      .send(new GetObjectCommand({ Bucket: STORAGE_BUCKET as string, Key: `firms/${firmId}/templates/${id}.json` }))
      .then((res) => res.Body?.transformToString('utf-8'))
      .then((json) => JSON.parse(json!))
      .catch((err) => {
        console.error(`Could not fetch fields and dsFieldMapping for ${id}`, err);
        return JSON.stringify({});
      }),
  );

  const allDsFieldMappings = await Promise.all(compositeTemplatePromises);

  for (let i = 0; i < compositeTemplatesWithDetails.length; i++) {
    const { dsFieldMapping = {}, projectJson = {}, signers = {} } = allDsFieldMappings[i];
    compositeTemplatesWithDetails[i].dsFieldMapping = dsFieldMapping;
    compositeTemplatesWithDetails[i].projectJson = projectJson;
    compositeTemplatesWithDetails[i].uiSigners = signers;
  }

  return { fields: {}, dsFieldMapping: {}, projectJson: {}, signers: {} };
};

const formFields = (documentId, dsFieldMapping = {}, args) => {
  const docGenFormFieldRequest = docusign.DocGenFormFieldRequest.constructFromObject({
    docGenFormFields: [
      docusign.DocGenFormFields.constructFromObject({
        documentId,
        docGenFormFieldList: Object.entries(dsFieldMapping).map(([tabLabel, bitsyFieldKey]) => {
          const val = JSONPath(bitsyFieldKey as string, args, undefined, undefined)[0];
          const stringVal = !isNil(val) ? val.toString() : '';
          // replace all \n with \\n, because docusign will not work with \n
          let sanitizedStringVal = stringVal.replace(/\n/g, '\\n');
          // replace all \t with \\t, because docusign will not work with \t
          sanitizedStringVal = sanitizedStringVal.replace(/\t/g, '\\t');
          // replace double quotes with single quotes
          sanitizedStringVal = sanitizedStringVal.replace(/"/g, "'");
          if (sanitizedStringVal) {
            // trim empty spaces
            sanitizedStringVal = sanitizedStringVal.trim();
          }

          const docGenFormField = docusign.DocGenFormField.constructFromObject({
            name: tabLabel,
            value: sanitizedStringVal,
          });
          return docGenFormField;
        }),
      }),
    ],
  });

  return docGenFormFieldRequest;
};

const getInlineTemplateTabs = (roleName: string) => {
  const map = {
    client_1: 'SIGNER1',
    client_2: 'SIGNER2',
    advisor: 'ADVISOR1',
    firm: 'FIRM',
  };

  const role = map[roleName];
  return {
    textTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    numberTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    listTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    noteTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    dateTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    radioGroupTabs: [
      {
        groupName: `ESIG_ADVISORDOC_${role}_\\*`,
        radios: [
          {
            locked: 'false',
          },
        ],
      },
    ],
    checkboxTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    tabGroups: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    fullNameTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    dateSignedTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    signHereTabs: [
      {
        // optional: 'false',
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    initialHereTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
    emailAddressTabs: [
      {
        tabLabel: `ESIG_ADVISORDOC_${role}_\\*`,
      },
    ],
  };
};

export const getDsClient = async (clientId, impersonatedUserGuid, rsaKey, basePath = defaultBasePath) => {
  const dsApi = new docusign.ApiClient();
  const accessToken = await dsJwtAuth.getToken(clientId, impersonatedUserGuid, rsaKey.replace(/\\n/gm, '\n'));

  console.log('accessToken', accessToken);

  dsApi.addDefaultHeader('Authorization', 'Bearer ' + accessToken);
  dsApi.setBasePath(`${basePath}/restapi`);

  return dsApi;
};

export const listTemplates = async (docusignCred: DocusignCred, folderId?: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const templatesApi = new docusign.TemplatesApi(dsApi);

  try {
    const results = await templatesApi.listTemplates(accountId, {
      folderIds: [folderId],
      // include: 'documents',
    });
    return results.envelopeTemplates;
  } catch (err) {
    console.error('Unable to fetch templates', err);
    throw err;
  }
};

export const downloadDocument = async (docusignCred: DocusignCred, envelopeId: string, documentId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);
  return envelopesApi.getDocument(accountId, envelopeId, documentId, null);
};

export const getRecipientView = async (docusignCred: DocusignCred, envelopeId: string, preview: boolean, recipient: any) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const { name, email, recipientId, roleName, firmId } = recipient;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  const returnUrl = `${getFrontendBaseUrl(firmId)}/esign-callback?deliveryMethod=embedded&firmId=${firmId}&email=${encodeURIComponent(
    email,
  )}&envelopeId=${envelopeId}&roleName=${roleName}`;

  if (!preview) {
    const recipientViewRequest = docusign.RecipientViewRequest.constructFromObject({
      authenticationMethod: 'None',
      clientUserId: email,
      recipientId,
      returnUrl,
      userName: name,
      email: email,
    });
    return envelopesApi.createRecipientView(accountId, envelopeId, {
      recipientViewRequest,
    });
  }

  console.log('creating recipient preview request...');
  const recipientPreviewRequest = new docusign.RecipientPreviewRequest.constructFromObject({
    authenticationMethod: 'None',
    recipientId,
    returnUrl,
  });

  return envelopesApi.createEnvelopeRecipientPreview(accountId, envelopeId, {
    recipientPreviewRequest,
  });
};

export const getRecipientTabs = async (docusignCred: DocusignCred, envelopeId: string, recipientId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  return envelopesApi.listTabs(accountId, envelopeId, recipientId);
};

export const voidEnvelope = async (docusignCred: DocusignCred, envelopeId: string, voidedReason: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);
  const envelope = {
    status: 'voided',
    voidedReason,
  };

  return envelopesApi.update(accountId, envelopeId, { envelope });
};

export const listRecipients = async (docusignCred: DocusignCred, envelopeId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  return envelopesApi.listRecipients(accountId, envelopeId);
};

export const getEnvelope = async (docusignCred: DocusignCred, envelopeId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  return envelopesApi.getEnvelope(accountId, envelopeId);
};

export const updateEnvelope = async (docusignCred: DocusignCred, envelopeId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  const envelope = {
    status: 'sent',
  };

  // if (payload.deliveryMethod === 'embedded') {
  //   // preview envelopes are created with delivery method email
  //   console.log('Changing deliver method as well');
  //   const signers = Object.values(payload.recipients)
  //     .filter((s: any) => s.role === 'signer')
  //     .map((s: any) => {
  //       const obj = {
  //         name: s.name,
  //         recipientId: s.recipientId,
  //         clientUserId: s.email,
  //         email: s.email,
  //       };
  //       return docusign.Signer.constructFromObject(obj);
  //     });

  //   const recipients = docusign.Recipients.constructFromObject({ signers });

  //   envelope['recipients'] = recipients;
  // }

  return envelopesApi.update(accountId, envelopeId, {
    envelope,
  });
};

export const getEnvelopes = async (docusignCred: DocusignCred) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  const now = new Date();
  now.setDate(now.getDate() - 30);
  const options = { fromDate: now.toISOString() };

  return envelopesApi.listStatusChanges(accountId, options);
};

export const listDocuments = async (docusignCred: DocusignCred, envelopeId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  return envelopesApi.listDocuments(accountId, envelopeId);
};

export const resendSigningEmail = async (docusignCred: DocusignCred, envelopeId: string, recipient: any) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);
  const { name, email, recipientId } = recipient;

  console.log(`Resending signing email to recipient ${recipientId} on envelope ${envelopeId}...`);

  const docusignSigner = docusign.Signer.constructFromObject({
    name,
    email,
    recipientId,
  });

  const recipients = docusign.Recipients.constructFromObject({
    signers: [docusignSigner],
  });

  return envelopesApi.updateRecipients(accountId, envelopeId, {
    recipients,
    resendEnvelope: true,
  });
};

export const markComplete = async (docusignCred: DocusignCred, envelopeId: string, dbRecipients: any[]) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  console.log('Marking envelope as completed with following signers:', dbRecipients);

  const docusignSigners = dbRecipients.map((r) =>
    docusign.Signer.constructFromObject({
      name: r.name,
      email: r.email,
      recipientId: r.recipientId,
      recipientType: 'carboncopy',
    }),
  );

  const recipients = docusign.Recipients.constructFromObject({
    signers: [],
    carbonCopies: docusignSigners,
  });

  return envelopesApi.updateRecipients(accountId, envelopeId, {
    recipients,
  });
};

export const listTemplateDocuments = async (docusignCred: DocusignCred, templateId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const templatesApi = new docusign.TemplatesApi(dsApi);

  return templatesApi.listDocuments(accountId, templateId);
};

export const listTemplateTabs = async (docusignCred: DocusignCred, templateId: string) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, basePath } = docusignCred;
  const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);
  const templatesApi = new docusign.TemplatesApi(dsApi);

  const documents = await templatesApi.listDocuments(accountId, templateId);
  const documentIds = documents.templateDocuments.map((d) => d.documentId);
  const tabs = await Promise.all(documentIds.map((documentId) => templatesApi.getDocumentTabs(accountId, templateId, documentId)));
  return tabs.reduce((acc, val) => {
    Object.keys(val).forEach((key) => {
      if (acc[key]) {
        acc[key] = acc[key].concat(val[key]);
      } else {
        acc[key] = val[key];
      }
    });
    return acc;
  }, {});
};

export const createEnvelope = async (docusignCred: DocusignCred, finpaceTemplate: any, payload: any) => {
  const { accountId, clientId, impersonatedUserGuid, rsaKey, brandId, basePath } = docusignCred;
  const { isDocGen, includeDisclosures, sendDisclosuresWhen = 'with-contract', authenticationMode } = finpaceTemplate;
  const { advisor, firm, preview, disclosureDocs = [], advisorDocs = [], compositeTemplates: compositeTemplatesWithDetails } = payload;

  const getDsApiAndPopulateRecipients = async () => {
    const dsApi = await getDsClient(clientId, impersonatedUserGuid, rsaKey, basePath);

    console.time('Getting dsApi and recipients');
    const templatesApi = new docusign.TemplatesApi(dsApi);

    // TODO: might be some room for perf improvements,
    // if there are multiple templates with same id, we can fetch recipients only once
    const allDsRecipients = await Promise.all(
      compositeTemplatesWithDetails.map((t) => {
        if (!t.dsTemplateId) {
          return Promise.resolve(null);
        }
        return templatesApi.listRecipients(accountId, t.dsTemplateId, { includeTabs: true, includeExtended: true });
      }),
    );

    for (let i = 0; i < compositeTemplatesWithDetails.length; i++) {
      compositeTemplatesWithDetails[i].dsRecipients = allDsRecipients[i];
    }

    console.timeEnd('Getting dsApi and recipients');
    return { dsApi };
  };

  const getAdditionalDocs = async () => {
    if ((!includeDisclosures || sendDisclosuresWhen !== 'with-contract' || !disclosureDocs?.length) && !advisorDocs?.length) {
      return [];
    }

    console.time('Fetching additional docs');

    const allDocs = [...disclosureDocs, ...advisorDocs];
    const additionalDocsPromises = allDocs.map((document, idx) => {
      console.log('additional document', document);

      return s3
        .send(new GetObjectCommand({ Bucket: STORAGE_BUCKET as string, Key: `public/${document.link}` }))
        .then((res) => res.Body?.transformToString('base64'))
        .then(async (documentBase64) => {
          let documentName = document.name;

          if (documentName.endsWith('.pdf')) {
            documentName = documentName.slice(0, -4);
          }

          const doc = docusign.Document.constructFromObject({
            // documentBase64: pdf.replace(/^data:application\/pdf;base64,/, ''),
            documentBase64,
            transformPdfFields: 'true',
            // "assignTabsToRecipientId": "1",
            name: documentName,
            fileExtension: 'pdf',
            documentId: idx + 2,
          });

          return doc;
        })
        .catch((err) => {
          console.error('unable to fetch the document from S3', err.message);
          return null;
        });
    });

    const additionalDocs = await Promise.all(additionalDocsPromises);
    console.timeEnd('Fetching additional docs');

    return additionalDocs.filter((d) => d);
  };

  // parallelize dsApi and S3 calls
  const [{ dsApi }, additionalDocs] = await Promise.all([
    // this function also populates compositeTemplatesWithDetails with dsRecipients
    getDsApiAndPopulateRecipients(),
    getAdditionalDocs(),
    // this function also populates compositeTemplatesWithDetails with dsFieldMapping
    populateDocusignMappingsFromS3(firm.id, compositeTemplatesWithDetails),
  ]);

  const dbSigners = {};

  const overallSigners = compositeTemplatesWithDetails.reduce((acc, t) => {
    const { signers } = t;
    return [...acc, ...signers];
  }, []);

  for (let i = 0; i < compositeTemplatesWithDetails.length; i++) {
    const compositeTemplate = compositeTemplatesWithDetails[i];

    if (!compositeTemplate.dsTemplateId) {
      compositeTemplate.dsRecipients = getRecipientsFromUiSigners(compositeTemplate.uiSigners, payload);
    }

    const { dsRecipients, dsFieldMapping, signers, templateId, dsTemplateId } = compositeTemplate;

    // gwn models are assigned to the client with first templateId
    assignGwnFundAllocationFields(payload.client, dsFieldMapping, compositeTemplatesWithDetails[0].templateId);

    const prefillPayload = { ...payload, client: { ...payload.client, ...(payload.client[`${templateId}::${i}`] || {}) } };

    for (const compositeSigner of signers) {
      const signer = dsRecipients.signers.find((s) => s.roleName === compositeSigner);
      if (!signer) {
        continue;
      }

      const signerDetails = getSignerDetails(compositeSigner, payload, `${templateId}::${i}`);

      if (!signerDetails.email) {
        continue;
      }

      signer.name = signerDetails.name;
      signer.email = signerDetails.email;

      if (signerDetails.routingOrder) {
        signer.routingOrder = signerDetails.routingOrder;
      }

      if (authenticationMode === 'accessCode' && signerDetails.accessCode) {
        console.log('Setting access code for signer');
        signer.accessCode = signerDetails.accessCode;
      }

      // https://stackoverflow.com/questions/21303672/can-we-enable-both-embedded-and-remote-sign-in-docusign-api-using-c/28815901#28815901
      signer.embeddedRecipientStartURL = 'SIGN_AT_DOCUSIGN';

      if (signer.roleName === 'client_1' || signer.roleName === 'client_2') {
        signer.emailNotification = {
          emailSubject: `${advisor.name} has sent the documents for your review.`,
          emailBody: `Greetings ${signer.name}!<br><br>${advisor.name} has sent the documents for your review. ${
            signer.accessCode ? 'Please use last four digits of your SSN for accessing the document.' : ''
          }<br><br><br>Best Regards,<br>${advisor.name}<br>${firm.name || ''}`,
        };
      }

      // current issue is that embedded signer will also get the email, which is not desired
      // because unable to remove clientUserId from the recipient after creation
      signer.clientUserId = signerDetails.email;

      // signer.customFields = [firm.id, signer.roleName]; // TODO: change into composite template, if we need firmId in the return url

      if (dsTemplateId && signer.tabs && !isDocGen) {
        const signerPrefilledTabs = prefillTabs(signer.tabs, prefillPayload, dsFieldMapping);

        signer.tabs = signerPrefilledTabs;

        delete signer.tabs.signHereTabs;
        delete signer.tabs.dateSignedTabs;
      }

      if (!dsTemplateId) {
        const signHere = docusign.SignHere.constructFromObject({
          anchorString: `/${signer.roleName}__**signHere**/`,
          anchorYOffset: '10',
          anchorUnits: 'pixels',
          anchorXOffset: '20',
        });

        const initialHere = docusign.InitialHere.constructFromObject({
          anchorString: `/${signer.roleName}__**initialHere**/`,
          anchorYOffset: '10',
          anchorUnits: 'pixels',
          anchorXOffset: '20',
        });

        const dateSigned = docusign.DateSigned.constructFromObject({
          anchorString: `/${signer.roleName}__**dateSigned**/`,
          anchorYOffset: '10',
          anchorUnits: 'pixels',
          anchorXOffset: '20',
        });

        const fullName = docusign.FullName.constructFromObject({
          anchorString: `/${signer.roleName}__**fullName**/`,
          anchorYOffset: '10',
          anchorUnits: 'pixels',
          anchorXOffset: '20',
        });

        const signerTabs = docusign.Tabs.constructFromObject({
          signHereTabs: [signHere],
          initialHereTabs: [initialHere],
          dateSignedTabs: [dateSigned],
          fullNameTabs: [fullName],
        });

        signer.tabs = signerTabs;
      }

      dbSigners[signer.roleName] = dbSigners[signer.roleName] || {
        ...signerDetails,
        status: 'sent',
        role: 'signer',
        recipientId: signer.recipientId,
        roleName: signer.roleName,
        routingOrder: signer.routingOrder,
      };
    }

    for (const cc of dsRecipients.carbonCopies) {
      const signerDetails = getSignerDetails(cc.roleName, payload, `${templateId}::${i}`);

      if (overallSigners.includes(cc.roleName) || dbSigners[cc.roleName]) {
        // we can't add cc if they are a signer in any of the templates
        // we can't have cc and signer with same roleName, that's why we do signers first
        continue;
      }

      if (!signerDetails.email) {
        continue;
      }

      cc.email = signerDetails.email;
      cc.name = signerDetails.name;

      dbSigners[cc.roleName] = dbSigners[cc.roleName] || {
        name: cc.name,
        email: cc.email,
        recipientId: cc.recipientId,
        roleName: cc.roleName,
        status: 'sent',
        role: 'cc',
        routingOrder: cc.routingOrder,
      };
    }
  }

  const env = new docusign.EnvelopeDefinition();
  env.status = preview || isDocGen || authenticationMode === 'sms' ? 'created' : 'sent';

  if (brandId) {
    env.brandId = brandId;
  }

  env.emailSettings = docusign.EmailSettings.constructFromObject({
    replyEmailNameOverride: advisor.name,
    replyEmailAddressOverride: advisor.email,
  });

  // Configure notifications
  if (firm.settings?.signingReminders) {
    const { enabled, delay, frequency } = firm.settings.signingReminders;

    let useCustomNotifications = false;

    const reminders = new docusign.Reminders();

    if (enabled !== undefined) {
      reminders.reminderEnabled = enabled.toString();

      if (enabled) {
        useCustomNotifications = true;
      }
    }

    if (useCustomNotifications) {
      if (delay !== undefined) {
        reminders.reminderDelay = delay.toString();
      }

      if (frequency !== undefined) {
        reminders.reminderFrequency = frequency.toString();
      }

      const notification = new docusign.Notification();
      notification.useAccountDefaults = 'false';
      notification.reminders = reminders;
      env.notification = notification;

      console.log('Using custom firm notifications: ', notification);
    }
  }

  env.eventNotification = {
    loggingEnabled: 'true',
    recipientEvents: [
      { recipientEventStatusCode: 'Sent', includeDocuments: 'false' },
      { recipientEventStatusCode: 'Completed', includeDocuments: 'false' },
      { recipientEventStatusCode: 'Declined', includeDocuments: 'false' },
    ],
    eventData: {
      version: 'restv2.1',
      format: 'json',
      includeData: ['recipients'],
    },
    url: `${getBaseUrl(true)}/firms/${firm.id}/docusign/callback`,
  };

  const compositeTemplates = await Promise.all(
    compositeTemplatesWithDetails.map(async (t, idx) => {
      // Add the recipients to the envelope object
      const recipients = docusign.Recipients.constructFromObject({
        signers: t.dsRecipients.signers,
        carbonCopies: t.dsRecipients.carbonCopies,
      });

      if (!t.dsTemplateId) {
        const htmlDefinition = new docusign.DocumentHtmlDefinition();
        const prefillPayload = { ...payload, client: { ...payload.client, ...(payload.client[`${t.templateId}::${idx}`] || {}) } };

        const { fullhtml } = await hydrateRichTextHtml(t.projectJson, prefillPayload);
        htmlDefinition.source = fullhtml;

        const document = new docusign.Document();
        document.name = t.title || 'Document';
        document.documentId = '1'; // a label used to reference the doc
        document.htmlDefinition = htmlDefinition;

        return docusign.CompositeTemplate.constructFromObject({
          compositeTemplateId: idx + 1,
          // Add the recipients via an inlineTemplate
          inlineTemplates: [
            docusign.InlineTemplate.constructFromObject({
              sequence: '1',
              recipients,
            }),
          ],
          document,
        });
      }

      return docusign.CompositeTemplate.constructFromObject({
        compositeTemplateId: idx + 1,
        serverTemplates: [
          docusign.ServerTemplate.constructFromObject({
            sequence: '1',
            templateId: t.dsTemplateId,
          }),
        ],
        inlineTemplates: [
          docusign.InlineTemplate.constructFromObject({
            sequence: '2',
            recipients,
          }),
        ],
      });
    }),
  );

  // RTE document
  // TODO: we had to this earlier, need to test once without this, otherwise add in case of docGen
  // env.emailSubject = `${advisor.name} has sent the documents for your review.`;

  const addDocs = additionalDocs.map((additionalDoc) =>
    docusign.CompositeTemplate.constructFromObject({
      inlineTemplates: [
        docusign.InlineTemplate.constructFromObject({
          sequence: '1',
          recipients: {
            signers: Object.values(dbSigners)
              .filter((s: any) => s.role === 'signer')
              .map((s: any) => ({
                email: s.email,
                name: s.name,
                recipientId: s.recipientId,
                roleName: s.roleName,
                routingOrder: s.routingOrder,
                // defaultRecipient: idx === 0 ? 'true' : 'false',
                tabs: getInlineTemplateTabs(s.roleName),
              })),
          },
        }),
      ],
      document: additionalDoc,
    }),
  );

  if (addDocs.length) {
    compositeTemplates.push(...addDocs);
  }

  if (compositeTemplates.length) {
    env.compositeTemplates = compositeTemplates;
  }

  // increase the timeout
  dsApi.timeout = 4 * 60 * 1000;
  const envelopesApi = new docusign.EnvelopesApi(dsApi);

  console.time('Sending envelope');
  const envelope = await envelopesApi.createEnvelope(accountId, {
    envelopeDefinition: env,
    mergeRolesOnDraft: true,
  });
  console.timeEnd('Sending envelope');

  if (isDocGen) {
    console.log('DocGen template detected, generating document...');
    // Step 5. Get the document id
    const docGenFormFieldsResponse = await envelopesApi.getEnvelopeDocGenFormFields(accountId, envelope.envelopeId);
    const documentIdGuid = docGenFormFieldsResponse.docGenFormFields[0].documentId;

    // Step 6. Merge the data fields
    const prefillPayload = {
      ...payload,
      client: { ...payload.client, ...(payload.client[`${compositeTemplatesWithDetails[0].templateId}::${0}`] || {}) },
    };

    const formFieldsData = formFields(documentIdGuid, compositeTemplatesWithDetails[0].dsFieldMapping, prefillPayload);
    console.log('Updating envelope with form fields: %o', formFieldsData);
    await envelopesApi.updateEnvelopeDocGenFormFields(accountId, envelope.envelopeId, {
      docGenFormFieldRequest: formFieldsData,
    });
  }

  const envelopeRecipients = await envelopesApi.listRecipients(accountId, envelope.envelopeId);

  if (authenticationMode === 'sms') {
    // Note: somehow setting the smsAuthentication in the envelope definition does not work
    // so we have to update the recipients, and create the envelope in 'created' status
    // and then update the envelope status to 'sent' after updating the recipients
    const signers = envelopeRecipients.signers;
    signers.forEach((signer) => {
      const phoneNumber = dbSigners[signer.roleName].phoneNumber;
      const sanitizedNumber = phoneNumber?.replace(/[^\d+]/g, '');
      if (signer.idCheckConfigurationName === 'SMS Auth $' && sanitizedNumber) {
        console.log('Setting SMS authentication for signer');
        signer.smsAuthentication = { senderProvidedNumbers: [`+1 ${phoneNumber}`] };
      }
    });

    const recipients = docusign.Recipients.constructFromObject({
      signers,
    });

    await envelopesApi.updateRecipients(accountId, envelope.envelopeId, {
      recipients,
    });
  }

  if (isDocGen || authenticationMode === 'sms') {
    if (!preview) {
      const sendEnvelopeReq = docusign.Envelope.constructFromObject({
        status: 'sent',
      });

      console.log('Marking envelope as completed...');
      await envelopesApi.update(accountId, envelope.envelopeId, { envelope: sendEnvelopeReq });
      envelope.status = 'sent';
    }
  }

  const { signers: envelopeSigners, carbonCopies: envelopeCarbonCopies } = envelopeRecipients;
  for (const s of Object.values(dbSigners) as any[]) {
    if (s.role === 'signer') {
      dbSigners[s.roleName].recipientId = envelopeSigners.find((es) => es.roleName === s.roleName)?.recipientId;
    } else if (s.role === 'cc') {
      dbSigners[s.roleName].recipientId = envelopeCarbonCopies.find((es) => es.roleName === s.roleName)?.recipientId;
    }
  }

  return {
    envelope,
    recipients: dbSigners,
  };
};
