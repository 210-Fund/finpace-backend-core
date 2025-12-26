import fetch from 'node-fetch';
import convert from 'xml-js';
import { capitalizeFirstLetter, convertDateToMilitary } from '../../../libs/utils';

// reserved fields
// <TrustAgreementDate></TrustAgreementDate>
// <TrustFBOPhone></TrustFBOPhone>
// <Bankphoneext></Bankphoneext>
// <ClientLifeInsuranceAmnt></ClientLifeInsuranceAmnt>
// <ClientGreenCard></ClientGreenCard>
// <TrustPlanType></TrustPlanType>
// <ClientAcctPhone></ClientAcctPhone>
// <ClientEmployerSuite></ClientEmployerSuite>
// <ClientEmployerfax></ClientEmployerfax>
// <ClientGCExp></ClientGCExp>
// <TrustGiftState></TrustGiftState>
// <TrustFBOAddress></TrustFBOAddress>
// <ClientRetireDate></ClientRetireDate>
// <ClientGCIssDate></ClientGCIssDate>
// <BankAccountType></BankAccountType>
// <BankZip></BankZip>
// <CompanyEmail></CompanyEmail>
// <BankRoute></BankRoute>
// <ClientPhoto></ClientPhoto>
// <CompanyTaxID></CompanyTaxID>
// <ClientGCJur></ClientGCJur>
// <CompanyAddress></CompanyAddress>
// <CompanyName></CompanyName>
// <CompanyContactName></CompanyContactName>
// <CompanyState></CompanyState>
// <CompanyPhone></CompanyPhone>
// <CompanyFax></CompanyFax>
// <CompanyParticipant2></CompanyParticipant2>
// <CompanyCity></CompanyCity>
// <CompanyZip></CompanyZip>
// <CompanySuite></CompanySuite>
// <CompanyParticipant1></CompanyParticipant1>
// <CompanyPhoneExt></CompanyPhoneExt>
// <TrustFBOCity></TrustFBOCity>
// <ClientAcctPhext></ClientAcctPhext>
// <ClientLegalApt></ClientLegalApt>
// <ClientLivingtrust></ClientLivingtrust>
// <TrustPlanName></TrustPlanName>
// <ClientApt></ClientApt>
// <TrustTaxID></TrustTaxID>
// <TrustCustodian></TrustCustodian>
// <TrustFBOName></TrustFBOName>
// <JointIncome></JointIncome>
// <BankCity></BankCity>
// <BankFax></BankFax>
// <BankName></BankName>
// <ClientAttorneyPhext></ClientAttorneyPhext>
// <ClientEmployerPhoneExt></ClientEmployerPhoneExt>
// <BankAddress></BankAddress>
// <BankState></BankState>
// <BankPO></BankPO>
// <BankBranch></BankBranch>
// <ClientSalutation></ClientSalutation>
// <TrustFBOPhoneExt></TrustFBOPhoneExt>
// <TrustFBOZip></TrustFBOZip>
// <BankPhone></BankPhone>
// <BankAccount></BankAccount>
// <TrustFBOSuite></TrustFBOSuite>
// <TrustFBOState></TrustFBOState>
// <ClientAccountant></ClientAccountant>
//<SpouseGreenCard></SpouseGreenCard>
// <SpouseGCIssDate></SpouseGCIssDate>
// <SpouseGCJur>United States</SpouseGCJur>
// <SpouseEmployerPhoneExt></SpouseEmployerPhoneExt>
// <SpouseGCExp></SpouseGCExp>
// <SpouseEmployerSuite></SpouseEmployerSuite>
// <SpouseSalutation></SpouseSalutation>
// <SpouseEmployerFax></SpouseEmployerFax>

const getDate = () => {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0'); // Months are 0-based, so we need to add 1
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
};

const getAutoLaunchForms = (client) => {
  const filename = client.laserAppForms.map((form) => ({
    _attributes: { regtype: 'ALL', majv: form.majv },
    _text: form.filename,
  }));

  return convert.js2xml({ filename }, { compact: true, spaces: 1 });
};

const getBeneficiary = (client) => {
  const benes = client.beneficiaries;
  if (!benes?.length) {
    return `<Beneficiaries />`;
  }

  const beneficiaries = benes.map((bene) => {
    // reserved fields
    // <Occupation></Occupation>
    // <EmployerName></EmployerName>
    // <EmpAddress></EmpAddress>
    // <EmpCity></EmpCity>
    // <EmpZip></EmpZip>
    // <EmpState></EmpState>
    // <EmployerPhone></EmployerPhone>
    // <EmpPhoneExt></EmpPhoneExt>

    return `
    <Beneficiary>
      <CLIENT_ID>${client.id}</CLIENT_ID>
      <Email>${bene.beneficiaryEmail || bene.email || ''}</Email>
      <First>${bene.firstName || ''}</First>
      <Mi>${bene.middleInitial || ''}</Mi>
      <Last>${bene.lastName || ''}</Last>
      <AptNo></AptNo>
      <Address>${bene.address || ''}</Address>
      <City>${bene.city || ''}</City>
      <State>${bene.state || ''}</State>
      <Zip>${bene.zipCode || ''}</Zip>
      <SSN>${bene.ssn || ''}</SSN>
      <HomePhone>${bene.daytimePhone || bene.phoneNumber || ''}</HomePhone>
      <Percentage>${bene.sharePercentage || ''}</Percentage>
      <Relationship>${bene.relationship || ''}</Relationship>
      <DOB>${convertDateToMilitary(bene.dateOfBirth) || ''}</DOB>
    </Beneficiary>`;
  });

  return `<Beneficiaries>${beneficiaries.join('')}</Beneficiaries>`;
};

const getSecondInvestorDetails = (client) => {
  const si = {
    ...(client.secondInvestor || {}),
    ...(client.custom?.secondInvestor || {}),
  };

  if (!client.includeSecondInvestor) {
    return '';
  }

  return `
    <SpouseEmployerName>${si.employerName || ''}</SpouseEmployerName>
    <SpouseEmployerZip>${si.employerZip || ''}</SpouseEmployerZip>
    <SpouseEmployerCity>${si.employerCity || ''}</SpouseEmployerCity>
    <SpouseEmployerPhone>${si.employerPhone || ''}</SpouseEmployerPhone>
    <SpouseEmployerState>${si.employerState || ''}</SpouseEmployerState>
    <SpousePPExp>${convertDateToMilitary(si.ids?.find((id) => id.type === 'passport')?.expirationDate) || ''}</SpousePPExp>
    <SpouseDrvLicExp>${convertDateToMilitary(si.ids?.find((id) => id.type === 'driversLicense')?.expirationDate) || ''}</SpouseDrvLicExp>
    <SpousePPIssDate>${convertDateToMilitary(si.ids?.find((id) => id.type === 'passport')?.issueDate) || ''}</SpousePPIssDate>
    <SpousePPJur>${si.ids?.find((id) => id.type === 'passport')?.issuer || ''}</SpousePPJur>
    <SpouseDrvLicIssDate>${convertDateToMilitary(si.ids?.find((id) => id.type === 'driversLicense')?.issueDate) || ''}</SpouseDrvLicIssDate>
    <SpousePassPort>${si.ids?.find((id) => id.type === 'passport')?.number || ''}</SpousePassPort>
    <SpouseDrvLicJur>${si.ids?.find((id) => id.type === 'driversLicense')?.issuer || ''}</SpouseDrvLicJur>
    <SpouseDrvLic>${si.ids?.find((id) => id.type === 'driversLicense')?.number || ''}</SpouseDrvLic>
    <SpouseIncome>${si.annualIncome || ''}</SpouseIncome>
    <SpouseFirstName>${si.firstName || ''}</SpouseFirstName>
    <SpouseMI>${si.middleInitial || ''}</SpouseMI>
    <SpouseLastName>${si.middleInitial || ''}</SpouseLastName>
    <SpouseSex>${capitalizeFirstLetter(si.sex || '')}</SpouseSex>
    <SpouseOccupation>${si.occupation || ''}</SpouseOccupation>
    <SpouseTaxBracket>${si.federalTaxBracket || ''}</SpouseTaxBracket>
    <SpouseEmployerAddress>${si.employerAddress || ''}</SpouseEmployerAddress>
    <SpouseCellPhone>${si.phoneNumber || ''}</SpouseCellPhone>
    <SpouseEmail>${si.email || ''}</SpouseEmail>
    <SpouseCitizenship>U.S. Citizen</SpouseCitizenship>
    <SpouseSSN>${si.ssn || ''}</SpouseSSN>
    <SpouseCountry>USA</SpouseCountry>
    <SpouseDOB>${convertDateToMilitary(si.dataOfBirth) || ''}</SpouseDOB>`;
};

export const upsertLaserAppClient = async ({ client, password, username, dHost }) => {
  const { laserAppForms } = client;

  if (!laserAppForms) {
    console.error('Laser App Forms not passed in client object', { client });
    throw {
      code: 400,
      message: 'laserAppForms should be passed as part of the client object.',
    };
  }

  const body = `
  <LAWEBDATA ssopass="${Buffer.from(password).toString('base64')}" ssouser="${username}" dhost="${dHost}">
    <ControlData>
      <User1 />
      <User2 />
      <User3 />
      <User4 />
      <User5 />
    </ControlData>
    <AutoLaunchForm>
      ${getAutoLaunchForms(client)}
    </AutoLaunchForm>
    <ContactRecord>
      <CLIENT_ID>${client.id}</CLIENT_ID>
      <ClientFirstName>${client.custom?.firstName || client.firstName || ''}</ClientFirstName>
      <ClientLastName>${client.custom?.lastName || client.lastName || ''}</ClientLastName>
      <ClientMI>${client.custom?.middleInitial || client.middleInitial || ''}</ClientMI>
      <ClientEmail>${client.custom?.email || client.email || ''}</ClientEmail>
      <ClientAddress>${client.custom?.address || client.address || ''}</ClientAddress>
      <ClientState>${client.custom?.state || client.state || ''}</ClientState>
      <ClientZip>${client.custom?.zipCode || client.zipCode || ''}</ClientZip>
      <ClientCity>${client.custom?.city || client.city || ''}</ClientCity>
      <ClientDOB>${convertDateToMilitary(client.custom?.dateOfBirth || client.dateOfBirth) || ''}</ClientDOB>
      <ClientLiquidAssets>${client.custom?.liquidNetWorth || client.liquidNetWorth || ''}</ClientLiquidAssets>
      <ClientSex>${capitalizeFirstLetter(client.custom?.sex || client.sex) || ''}</ClientSex>
      <ClientNetworth>${client.custom?.netWorth || client.netWorth || ''}</ClientNetworth>
      <ClientSSN>${client.custom?.ssn || client.ssn || ''}</ClientSSN>
      <ClientNumber>${client.id}</ClientNumber>
      <ClientIncome>${client.custom?.annualIncome || client.annualIncome || ''}</ClientIncome>
      <ClientCellPhone>${client.custom?.phoneNumber || client.phoneNumber || ''}</ClientCellPhone>
      <ClientHomePhone>${client.custom?.homePhoneNumber || client.homePhoneNumber || ''}</ClientHomePhone>
      <ClientMaintDate>${getDate()}</ClientMaintDate>
      <ClientMaintMsg>Last Time Maintained.</ClientMaintMsg>
      <ClientMaintNext>2030-12-09</ClientMaintNext>
      <ClientCitizenship>U.S. Citizen</ClientCitizenship>
      <ClientEmployerName>${client.custom?.employerName || client.employerName || ''}</ClientEmployerName>
      <ClientEmployerAddress>${client.custom?.employerAddress || client.employerAddress || ''}</ClientEmployerAddress>
      <ClientOccupation>${client.custom?.occupation || client.occupation || ''}</ClientOccupation>
      <ClientEmployerCity>${client.custom?.employerCity || client.employerCity || ''}</ClientEmployerCity>
      <ClientEmployerState>${client.custom?.employerState || client.employerState || ''}</ClientEmployerState>
      <ClientEmployerPhone>${client.custom?.employerPhone || client.employerPhone || ''}</ClientEmployerPhone>
      <ClientEmployerZip>${client.custom?.employerZipCode || client.employerZipCode || ''}</ClientEmployerZip>
      <ClientLegalAddress>${client.custom?.mailingAddress || client.mailingAddress || ''}</ClientLegalAddress>
      <ClientLegalCity>${client.custom?.mailingCity || client.mailingCity || ''}</ClientLegalCity>
      <ClientLegalZip>${client.custom?.mailingZipCode || client.mailingZipCode || ''}</ClientLegalZip>
      <ClientLegalState>${client.custom?.mailingState || client.mailingState || ''}</ClientLegalState>
      <ClientCountry>USA</ClientCountry>
      <ClientTaxBracket>${client.federalTaxBracket || ''}</ClientTaxBracket>
      <ClientMaritalStatus>${capitalizeFirstLetter(client.custom?.maritalStatus || client.maritalStatus || '')}</ClientMaritalStatus>
      <ClientDrvLicIssDate>${
        convertDateToMilitary(client.ids?.find((id) => id.type === 'driversLicense')?.issueDate) || ''
      }</ClientDrvLicIssDate>
      <ClientDrvLicExp>${
        convertDateToMilitary(client.ids?.find((id) => id.type === 'driversLicense')?.expirationDate) || ''
      }</ClientDrvLicExp>
      <ClientDrvLic>${client.ids?.find((id) => id.type === 'driversLicense')?.number || ''}</ClientDrvLic>
      <ClientDrvLicJur>${client.ids?.find((id) => id.type === 'driversLicense')?.issuer || ''}</ClientDrvLicJur>
      <ClientPassPort>${client.ids?.find((id) => id.type === 'passport')?.number || ''}</ClientPassPort>
      <ClientPPExp>${convertDateToMilitary(client.ids?.find((id) => id.type === 'passport')?.expirationDate) || ''}</ClientPPExp>
      <ClientPPJur>${client.ids?.find((id) => id.type === 'passport')?.issuer || ''}</ClientPPJur>
      <ClientPPIssDate>${convertDateToMilitary(client.ids?.find((id) => id.type === 'passport')?.issueDate) || ''}</ClientPPIssDate>
      <ClientExperience>${client.custom?.mf_investment_experience || client.mf_investment_experience || ''}</ClientExperience>
      <ClientObjective>${client.objective || client.custom?.investment_objective || client.investment_objective || ''}</ClientObjective>
      <ClientAttorney>${client.attorneyName || ''}</ClientAttorney>
      <ClientAttorneyPhone>${client.attorneyPhone || ''}</ClientAttorneyPhone>
      ${getSecondInvestorDetails(client)}
      ${getBeneficiary(client)}
    </ContactRecord>
  </LAWEBDATA>`;

  console.log(body);

  const res = await fetch('https://www.laserapp.net/forms/anywhere', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml',
    },
    body,
  });

  console.log(res.ok);
  const result = await res.json();
  console.log('Got successful response from laserapp anywhere', result);

  if (result.error) {
    throw {
      code: 500,
      message: result.msg,
    };
  }

  return {
    redurl: result.redurl,
  };
};
