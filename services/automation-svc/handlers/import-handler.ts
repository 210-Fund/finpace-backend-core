import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { getAllRedtailClients, getImportAccount, redtailGetContactMain } from '../redtail/contacts/getClientV2';
import { getAllWealthBoxClients, getBitsyContactObject, getWealthBoxClient } from '../wealthbox/contacts/getClientV2';
import { createClient } from './create-client';
import { getAccessTokenFromRefreshToken } from '../wealthbox/auth';
import { ddbClient } from '../../../libs/ddbClient';
import { ADVISOR_INTEGRATIONS_TABLE, FIRM_INTEGRATIONS_TABLE } from '../../../libs/config';

// "type": "import",
// "subtype": "integration|csv",
// "integration": "redtail|wealthbox",
// "integrationOwner": "advisor|firm",
// "csvPath": "s3://url",
// "disclosures": ["", ""],
// "forms": ["formId1", "formId2"]
// "tags": ["tag1", "tag2"]

export const importHandler = async (event) => {
  const { subtype, integration, integrationOwner, csvPath, disclosures, forms, advisorId, firmId, tags, clientType, integrationContactId } =
    event.detail;

  if (subtype === 'integration' && integration === 'redtail') {
    const redtailIntegration = await ddbClient.send(
      new GetCommand({
        TableName: (integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE) as string,
        Key: {
          id: integration,
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? advisorId : firmId,
        },
      }),
    );

    if (!redtailIntegration.Item) {
      return {
        status: 'failed',
        statusReason: 'Sorry, we could not find the Redtail integration, please go to integrations and connect Redtail',
        completedAt: new Date().toISOString(),
        resultArray: [],
      };
    }

    const { userkey, fields } = redtailIntegration.Item;

    let redtailClients: any[] = [];
    let originalLength = 0;

    if (integrationContactId) {
      // Import single contact
      const singleContact = await redtailGetContactMain(integrationContactId, userkey);
      console.log(`found single contact for ${integrationContactId}`, singleContact);
      redtailClients = [singleContact];
      originalLength = 1;
    } else {
      // Import all contacts
      redtailClients = await getAllRedtailClients({ userkey });
      originalLength = redtailClients.length;

      if (tags?.length) {
        redtailClients = redtailClients.filter((client: any) => {
          const redtailTags = client.tag_memberships?.map((tag) => tag.name?.toLowerCase()).filter(Boolean) || [];

          if (!redtailTags.length) {
            return false;
          }

          let tagMatch = true;
          // include if any of the tags match the tags in the filter use the some method
          for (const tag of tags) {
            if (!redtailTags.some((redtailTag) => redtailTag === tag.toLowerCase())) {
              console.log('tag not found', tag, redtailTags);
              tagMatch = false;
              break;
            }
          }

          return tagMatch;
        });
      }

      console.log(`filtered clients ${redtailClients.length} out of ${originalLength} clients based on tags`);
    }

    const resultArray: unknown[] = [];
    let failed = 0;
    for (const redtailClient of redtailClients) {
      const finpaceContact = await getImportAccount({ userkey, contact: redtailClient, fields });
      if (!finpaceContact?.email) {
        resultArray.push({
          status: 'failed',
          statusReason: 'no-email',
          name: finpaceContact.name,
          redtailContactId: finpaceContact.redtailContactId,
        });
        failed++;
        continue;
      }

      const res = await createClient({
        crmFields: finpaceContact,
        firmId,
        clientType,
        advisorId,
        source: subtype === 'integration' ? integration : 'csv',
      });

      if (res.status === 'failed') {
        failed++;
      }

      resultArray.push(res);
    }

    if (disclosures?.length) {
      // TODO: send disclosures to clients
    }

    if (forms?.length) {
      // TODO: send forms to clients or maybe envelopes directly
    }

    let msg = `Your Redtail import job has been completed. Summary: ${resultArray.length} clients imported, ${failed} failed`;

    if (integrationContactId) {
      msg = `Your single Redtail contact import job has been completed. Summary: ${resultArray.length} client imported, ${failed} failed`;
    } else if (tags?.length) {
      msg += `, ${originalLength - redtailClients.length} out of ${originalLength} clients were filtered out based on tags`;
    }

    return {
      status: 'completed',
      statusReason: msg,
      completedAt: new Date().toISOString(),
      resultArray,
    };
  }

  if (subtype === 'integration' && integration === 'wealthbox') {
    const wealthboxIntegration = await ddbClient.send(
      new GetCommand({
        TableName: (integrationOwner === 'advisor' ? ADVISOR_INTEGRATIONS_TABLE : FIRM_INTEGRATIONS_TABLE) as string,
        Key: {
          id: integration,
          [integrationOwner === 'advisor' ? 'advisorId' : 'firmId']: integrationOwner === 'advisor' ? advisorId : firmId,
        },
      }),
    );

    if (!wealthboxIntegration.Item) {
      return {
        status: 'failed',
        statusReason: 'wealthbox-integration-not-found',
        completedAt: new Date().toISOString(),
        resultArray: [],
      };
    }

    const { fields } = wealthboxIntegration.Item;

    try {
      const accessToken = await getAccessTokenFromRefreshToken(wealthboxIntegration.Item as any, firmId, advisorId);

      let contacts: any[] = [];
      if (integrationContactId) {
        const contact = await getWealthBoxClient(accessToken as string, integrationContactId);
        console.log(`found single contact for ${integrationContactId}`, contact);
        contacts = [contact];
      } else {
        const { contacts: allContacts } = await getAllWealthBoxClients(accessToken as string);
        contacts = allContacts;
      }
      const resultArray: unknown[] = [];

      for (const wealthboxClient of contacts) {
        if (wealthboxClient.status?.toLowerCase() === 'inactive') {
          continue;
        }

        if (wealthboxClient.type?.toLowerCase() !== 'person') {
          continue;
        }

        const householdMembers = wealthboxClient.household?.members || [];

        if (householdMembers.length > 1) {
          const self = householdMembers.find((member) => member.id === wealthboxClient.id);
          if (self && self.title.toLowerCase() !== 'head') {
            // this is not the head of the household
            continue;
          }

          // sometimes there can be multiple heads of the household
          // we will just take the member which has wealthboxClient.household.title === 'head'

          const heads = householdMembers.filter((member) => member.title.toLowerCase() === 'head');
          if (heads.length > 1 && wealthboxClient.household!.title.toLowerCase() !== 'head') {
            // this is not the head of the household
            continue;
          }
        }

        let tagMatch = true;
        if (tags?.length) {
          for (const tag of tags) {
            if (!wealthboxClient.tags?.some((wealthboxTag) => wealthboxTag.name.toLowerCase() === tag.toLowerCase())) {
              tagMatch = false;
              break;
            }
          }
        }

        if (!tagMatch) {
          continue;
        }

        const finpaceContact = getBitsyContactObject(fields, wealthboxClient);

        if (!finpaceContact?.email) {
          resultArray.push({
            status: 'failed',
            statusReason: 'no-email',
            wealthboxContactId: finpaceContact.wealthboxContactId,
          });
          continue;
        }

        const spouse = householdMembers.find((member) => member.title.toLowerCase() === 'spouse');
        const dependents = householdMembers.filter((member) => member.title.toLowerCase() === 'other dependent');

        if (spouse) {
          const spouseObject = contacts.find((contact: any) => contact.id === spouse.id);
          if (spouseObject) {
            finpaceContact.includeSecondInvestor = true;
            finpaceContact.secondInvestor = getBitsyContactObject(fields, spouseObject);
            // finpaceContact.spouseName = spouseObject.name;
            // finpaceContact.spouseEmail = spouseObject.email;
            // finpaceContact.spousePhone = spouseObject.phoneNumber || spouseObject.homePhoneNumber || spouseObject.workPhoneNumber;
          }
        }

        if (dependents.length) {
          const finpaceDependents = dependents.map((dependent) => {
            const dependentObject = contacts.find((contact: any) => contact.id === dependent.id);
            if (!dependentObject) {
              return {
                wealthboxContactId: dependent.id,
              };
            }
            return getBitsyContactObject(fields, dependentObject);
          });
          finpaceContact.dependents = finpaceDependents;
        }

        const res = await createClient({
          crmFields: finpaceContact,
          firmId,
          advisorId,
          clientType,
          source: subtype === 'integration' ? integration : 'csv',
        });

        resultArray.push(res);
      }

      return {
        status: 'completed',
        statusReason: 'success',
        completedAt: new Date().toISOString(),
        resultArray,
      };
    } catch (error) {
      console.error('Error importing clients from Wealthbox', error);
      return {
        status: 'failed',
        statusReason: error.message,
        completedAt: new Date().toISOString(),
        resultArray: [],
      };
    }
  }

  return {
    status: 'completed',
    statusReason: 'noop',
    completedAt: new Date().toISOString(),
    resultArray: [],
  };
};
