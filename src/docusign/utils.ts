import { JSONPath } from 'jsonpath-plus';
import mjml2html from 'mjml';

const isNil = (value) => value === undefined || value === null;

export const assignGwnFundAllocationFields = (client, dsFieldMapping = {}, templateId) => {
  if (!client || !client.gwn_funds_allocated || !client.gwn_funds_allocated[templateId]) {
    return;
  }

  let totalOfAllModels = 0;
  let totalOfAllFunds = 0;
  let totalOfAllEtfs = 0;
  let totalOfTier1 = 0;
  let totalOfTier2 = 0;

  for (const kind of Object.values(client.gwn_funds_allocated[templateId])) {
    for (const [, value] of Object.entries(kind as any)) {
      const { id, name, percentage, type, tier } = value as any;

      if (type === 'fund') {
        totalOfAllFunds += percentage;

        client['a_fundsAllocated'] ||= [];
        client['a_fundsAllocated'].push({
          fund_name: name,
          symbol: id,
          percentage: `${percentage}%`,
        });
      } else if (type === 'etf') {
        totalOfAllEtfs += percentage;

        client['a_etfAllocated'] ||= [];
        client['a_etfAllocated'].push({
          fund_name: name,
          symbol: id,
          percentage: `${percentage}%`,
        });
      } else {
        totalOfAllModels += percentage;
        client[id] = `${percentage}%`;
        dsFieldMapping[id] = `$.client.${id}`;
        if (tier === 1) {
          totalOfTier1 += percentage;
        } else if (tier === 2) {
          totalOfTier2 += percentage;
        }
      }
    }
  }

  if (totalOfAllFunds) {
    dsFieldMapping['total_of_all_funds'] = '$.client.total_of_all_funds';
    client['total_of_all_funds'] = `${totalOfAllFunds}%`;
  }

  if (totalOfAllEtfs) {
    dsFieldMapping['total_of_all_etfs'] = '$.client.total_of_all_etfs';
    client['total_of_all_etfs'] = `${totalOfAllEtfs}%`;
  }

  const totalOfAdvisorSelect = totalOfAllEtfs + totalOfAllFunds;

  if (totalOfAdvisorSelect) {
    dsFieldMapping['total_of_advisor_select'] = '$.client.total_of_advisor_select';
    client['total_of_advisor_select'] = `${totalOfAdvisorSelect}%`;
  }

  if (totalOfAllModels) {
    dsFieldMapping['total_of_all_models'] = '$.client.total_of_all_models';
    client['total_of_all_models'] = `${totalOfAllModels}%`;
  }

  if (totalOfTier1) {
    dsFieldMapping['total_of_tier1'] = '$.client.total_of_tier1';
    client['total_of_tier1'] = `${totalOfTier1}%`;
  }

  if (totalOfTier2) {
    dsFieldMapping['total_of_tier2'] = '$.client.total_of_tier2';
    client['total_of_tier2'] = `${totalOfTier2}%`;
  }

  console.log('prefilled docusign client %o', client);
};

const prefillTab = (tabType, tabLabel, args, dsFieldMapping = {}) => {
  let value = '';

  if (dsFieldMapping[tabLabel]) {
    const bitsyFieldKey = dsFieldMapping[tabLabel];

    switch (tabType) {
      case 'text':
        value = JSONPath(bitsyFieldKey, args, undefined, undefined)[0] ?? '';
        break;
      default:
        break;
    }
  }

  return value;
};

const prefillRadioTab = (groupName, args, radios, dsFieldMapping = {}) => {
  const bitsyFieldKey = dsFieldMapping[groupName];
  if (bitsyFieldKey) {
    for (const radio of radios) {
      if (radio.value === JSONPath(bitsyFieldKey, args, undefined, undefined)[0]?.toString()) {
        radio.selected = 'true';
        radio.locked = 'true';
        break;
      }
    }
  }
};

const prefillCheckBox = (tabLabel, args, checkbox, dsFieldMapping = {}) => {
  const bitsyFieldKey = dsFieldMapping[tabLabel];
  if (bitsyFieldKey && JSONPath(bitsyFieldKey, args, undefined, undefined)[0]) {
    checkbox.selected = 'true';
    checkbox.locked = 'true';
  }
};

export const prefillTabs = (tabs, args, dsFieldMapping) => {
  const prefilledTabs = tabs;

  Object.keys(tabs).forEach((tabsType) => {
    const tabsArray = tabs[tabsType];

    if (tabsArray && tabsArray.length) {
      tabsArray.forEach((tab, tidx) => {
        // delete documentId from tab
        delete prefilledTabs[tabsType][tidx].documentId;
        delete prefilledTabs[tabsType][tidx].recipientId;

        const { tabType, tabLabel, groupName, radios, conditionalParentLabel, conditionalParentValue } = tab;

        const isConditional = conditionalParentLabel ? true : false;

        let conditionIsMet = false;
        if (isConditional) {
          const parentBitsyFieldKey = dsFieldMapping[conditionalParentLabel] || '';
          const conditionalParentCurrentValue = JSONPath(parentBitsyFieldKey, args, undefined, undefined)[0];

          if (
            !isNil(conditionalParentCurrentValue) &&
            (conditionalParentCurrentValue.toString() === conditionalParentValue.toString() ||
              (conditionalParentCurrentValue.toString() === 'true' && conditionalParentValue.toString() === 'on') ||
              (conditionalParentCurrentValue.toString() === 'false' && conditionalParentValue.toString() === 'off') ||
              (conditionalParentValue.toString() === '##ANY##' && conditionalParentCurrentValue.toString()))
          ) {
            conditionIsMet = true;
          }
        }

        if (isConditional) {
          // Delete DocuSign conditional parent details (this seems to be broken in the DocuSign API)
          delete prefilledTabs[tabsType][tidx].conditionalParentLabel;
          delete prefilledTabs[tabsType][tidx].conditionalParentValue;

          // Lock the conditional fields
          if (!conditionIsMet) {
            prefilledTabs[tabsType][tidx]['locked'] = 'true';
          }
        }

        if (!isConditional || (isConditional && conditionIsMet)) {
          if (tabsType === 'radioGroupTabs') {
            prefillRadioTab(groupName, args, radios, dsFieldMapping);
            return;
          }

          if (tabsType === 'checkboxTabs') {
            prefillCheckBox(tabLabel, args, tab, dsFieldMapping);
            return;
          }

          const prefilledTabValue = prefillTab(tabType, tabLabel || groupName, args, dsFieldMapping);
          prefilledTabs[tabsType][tidx]['value'] = prefilledTabValue ?? '';

          if (!isNil(prefilledTabValue)) {
            prefilledTabs[tabsType][tidx]['locked'] = 'true';
          }
        }
      });
    }
  });

  return prefilledTabs;
};

export const getRecipientsFromUiSigners = (signers, payload) => {
  const routingOrders = {
    client_1: '1',
    client_2: '2',
    advisor: '3',
    firm: '4',
  };

  const { client } = payload;

  let uiSigners = signers.sort((a, b) => {
    return routingOrders[a.type] - routingOrders[b.type];
  });

  const shouldIncludeSecondInvestor = client.includeSecondInvestor === true && client.secondInvestor?.email;

  if (!shouldIncludeSecondInvestor) {
    // remove second investor
    uiSigners = uiSigners.filter((s) => s.type !== 'client_2');
  }

  let recipientId = 1;
  return {
    signers: uiSigners
      .filter((s) => s.role === 'signer')
      .map((fs) => ({
        roleName: fs.type,
        routingOrder: `${recipientId}`,
        recipientId: `${recipientId++}`,
      })),
    carbonCopies: uiSigners
      .filter((s) => s.role === 'cc')
      .map((fs) => ({
        roleName: fs.type,
        routingOrder: `${recipientId}`,
        recipientId: `${recipientId++}`,
      })),
  };
};

const getName = (client) => {
  if (!client) {
    return '';
  }
  return client.name || `${client.firstName ?? ''} ${client.lastName ?? ''}`.trim();
};

export const getSignerDetails = (roleName, args, templateId) => {
  const { firm, advisor, client } = args;

  const mergedClient = {
    ...client,
    ...(client[templateId] || {}),
  };

  let signerDetails = {
    name: '',
    email: '',
    accessCode: '',
    phoneNumber: '',
    routingOrder: '',
  };

  switch (roleName) {
    case 'client_1':
      signerDetails = {
        name: getName(mergedClient),
        email: mergedClient.email,
        // last 4 digits of SSN, first convert to string if it's a number
        accessCode: mergedClient.ssn?.toString().slice(-4),
        // remove special characters from phone number
        phoneNumber: mergedClient.phoneNumber,
        routingOrder: '1',
      };
      break;
    case 'client_2':
      signerDetails = {
        name: mergedClient.includeSecondInvestor ? getName(mergedClient.secondInvestor) : '',
        email: mergedClient.includeSecondInvestor ? mergedClient.secondInvestor?.email : '',
        // last 4 digits of SSN
        accessCode: mergedClient.includeSecondInvestor ? mergedClient.secondInvestor?.ssn?.toString().slice(-4) : '',
        phoneNumber: mergedClient.includeSecondInvestor ? mergedClient.secondInvestor?.phoneNumber : '',
        routingOrder: '2',
      };
      break;
    case 'advisor':
      signerDetails = {
        name: advisor.name,
        email: advisor.email,
        accessCode: advisor.ssn?.slice(-4),
        phoneNumber: advisor.phoneNumber,
        routingOrder: '3',
      };
      break;
    case 'firm':
      signerDetails = {
        name: firm.name,
        email: firm.executed_contract_email || firm.email,
        accessCode: '',
        phoneNumber: firm.phoneNumber || '',
        routingOrder: '4',
      };
      break;
    default:
      break;
  }

  const clnt = client[templateId] || {};

  if (clnt.includeSecondInvestor !== false && !signerDetails.email && clnt.email) {
    // it means it was client_2 as the roleName, and the second investor was not included
    // because someone was trying to fill signers: ['client_2', 'advisor'] kind of array
    signerDetails.email = clnt.email;
    signerDetails.name = getName(clnt);
    signerDetails.accessCode = clnt.ssn?.toString().slice(-4);
    signerDetails.phoneNumber = clnt.phoneNumber?.replace(/\D/g, '');
  }

  return signerDetails;
};

export const hydrateRichTextHtml = async (json, args) => {
  const mjmlString = EditorCore.toMJML({
    mode: 'production',
    element: json.content,
  });

  const { html } = await mjml2html(mjmlString, {});

  const fullhtml = html.replace(new RegExp('{{(.*?)}}', 'g'), (match) => {
    const variable = match.replace('{{', '').replace('}}', '').trim();
    if (
      variable.includes('**signHere**') ||
      variable.includes('**initialHere**') ||
      variable.includes('**dateSigned**') ||
      variable.includes('**fullName**')
    ) {
      return `/${variable}/`;
    }
    return args.client?.[variable] || ''; // TODO: change this json path
  });

  return { fullhtml };
};

const fieldMapping = {
  '**signHere**': 'signatureBase64',
  '**initialHere**': 'initialsBase64',
  '**dateSigned**': 'signedAt',
  '**fullName**': 'name',
};

export const hydrateRichTextHtmlV2 = async (json, args, recipients): Promise<string> => {
  let mjmlString = EditorCore.toMJML({
    mode: 'production',
    element: json.content,
  });

  mjmlString = mjmlString.replaceAll('<mj-divider></mj-divider>', '<mj-raw><div style="page-break-after: always;"></div></mj-raw>');

  const { html } = await mjml2html(mjmlString, {});

  const fullhtml = html.replace(new RegExp('{{(.*?)}}', 'g'), (match) => {
    const variable = match.replace('{{', '').replace('}}', '').trim();
    if (
      variable.includes('**signHere**') ||
      variable.includes('**initialHere**') ||
      variable.includes('**dateSigned**') ||
      variable.includes('**fullName**')
    ) {
      const [roleName, field] = variable.split('__');
      const signer = recipients[roleName];
      if (!signer) {
        return '';
      }

      const fv = fieldMapping[field];
      const value = signer[fv];

      if (value && fv.includes('Base64')) {
        return `<img src="${value}" style="width: 200px; height: 100%;" />`;
      }

      if (value && variable.includes('**dateSigned**')) {
        // convert date to locale string in mm/dd/yyyy format, and in EST timezone
        return new Date(value).toLocaleString('en-US', {
          timeZone: 'America/New_York',
          month: '2-digit',
          day: '2-digit',
          year: 'numeric',
        });
      }

      return value || '';
    }

    const val = JSONPath(variable as string, args, undefined, undefined)[0];
    // if val is boolean, return Yes or No
    if (typeof val === 'boolean') {
      return val ? 'Yes' : 'No';
    }

    return val ?? '';
  });

  return fullhtml;
};
