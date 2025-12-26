/* eslint-disable @typescript-eslint/no-unused-vars */
import { convertToBool, convertToNum } from '../../../libs/utils';
import { getBeneficiaryInfo } from './beneficiary-extract';

const formatDate = (input) => {
  if (!input) return '';
  // convert date in yyyy-mm-dd format to mm/dd/yyyy
  const datePart = input.match(/\d+/g),
    year = datePart[0].substring(0, 4), // get only two digits
    month = datePart[1], // get only two digits
    day = datePart[2]; // get only two digits

  return `${month}/${day}/${year}`;
};

export const toBitsyObjects = (name_id, ssoAttributes: any = {}) => {
  const {
    UID = [],
    UserFirstName = [],
    UserLastName = [],
    UserMiddleInitial = [],
    UserType = [],
    AdvisorName = [],
    AdvisorNumber = [],
    RRNumber = [],
    FidelityId = [],
    EmployerId = [],
    NameAccountTitleCustodian = [],
    FirstName = [],
    MiddleInitial = [],
    LastName = [],
    MailingAddress = [],
    StreetAddress = [],
    CityStateZip = [],
    City = [],
    State = [],
    Zip = [],
    Phone = [],
    BusinessPhone = [],
    Mobile = [],
    DOB = [],
    SSN = [],
    EmploymentStatus = [],
    EmployerName = [],
    EmployerAddress = [],
    EmployerStreetAddress = [],
    EmployerCity = [],
    EmployerState = [],
    EmployerZip = [],
    MaritalStatus = [],
    Occupation = [],
    YearsEmployed = [],
    DriverLicense = [],
    Passport = [],
    StateID = [],
    OtherGovtID = [],
    IdNumber = [],
    IdIssuer = [],
    OtherTypeId = [],
    OtherIdDescrip = [],
    IdDateIssued = [],
    IdDateExpires = [],
    IsUsCitizen = [],
    Email = [],
    Gender = [],
    AnnualIncome = [],
    Networth = [],
    LiquidNetWorth = [],
    TaxRate = [],
    AnnualExpenses = [],
    SpecialExpenses = [],
    TimeFrameSpecialExpenses = [],
    LiquidityNeeds = [],
    MutualAndExchangeFundsYearlyTran = [],
    MutualAndExchangeFundsExperience = [],
    IndividualStocksYearlyTran = [],
    IndividualStocksExperience = [],
    BondsExperience = [],
    BondsYearlyTran = [],
    OptionExperience = [],
    OptionYearlyTran = [],
    SecuritiesExperience = [],
    SecuritiesYearlyTran = [],
    AnnuitiesExperience = [],
    AnnuitiesYearlyTran = [],
    AlternativeExperience = [],
    AlternativeYearlyTran = [],
    MarginExperience = [],
    MarginYearlyTran = [],
    OverallTimeHorizon = [],
    DecConsultAdv = [],
    DecMyOwn = [],
    DecInvFriend = [],
    NASDAffilliated = [],
    AllowEmail = [],
    WebLogo = [],
    location = [],
  } = ssoAttributes;

  const advisorName = `${UserFirstName[0] || ''}${UserMiddleInitial[0] ? ` ${UserMiddleInitial[0]}` : ''}${
    UserLastName[0] ? ` ${UserLastName[0]}` : ''
  }`;
  const clientName = `${FirstName[0] || ''}${MiddleInitial[0] ? ` ${MiddleInitial[0]}` : ''}${LastName[0] ? ` ${LastName[0]}` : ''}`;

  const ids: unknown[] = [];

  let clientIdType = '';
  let driversLicenseNumber;
  if (DriverLicense[0] && DriverLicense[0] === 'Yes') {
    clientIdType = `Driver's License`;

    ids.push({
      type: 'driversLicense',
      number: IdNumber[0],
      issuer: IdIssuer[0],
      issueDate: formatDate(IdDateIssued[0]),
      expirationDate: formatDate(IdDateExpires[0]),
    });

    driversLicenseNumber = IdNumber[0];
  } else if (Passport[0] && Passport[0] === 'Yes') {
    clientIdType = 'Passport';

    ids.push({
      type: 'passport',
      number: IdNumber[0],
      issuer: IdIssuer[0],
      issueDate: formatDate(IdDateIssued[0]),
      expirationDate: formatDate(IdDateExpires[0]),
    });
  } else if (StateID[0] && StateID[0] === 'Yes') {
    clientIdType = 'State ID';
  } else if (OtherGovtID[0] && OtherGovtID[0] === 'Yes') {
    clientIdType = 'Other Government ID';
  } else if (OtherTypeId[0] && OtherTypeId[0] === 'Yes') {
    clientIdType = 'Other Type ID';
  }

  const beneficiaries = getBeneficiaryInfo(ssoAttributes);

  return {
    advisor: {
      name: advisorName || '',
      email: name_id || UID[0],
      advisorNumber: AdvisorNumber[0] || '',
      rrNumber: RRNumber[0] || '',
      masterAccountNumber: RRNumber[0] || '',
      logo: WebLogo[0] || '',
      fidelityId: FidelityId[0] || '',
    },
    client: {
      name: clientName,
      firstName: FirstName[0],
      middleInitial: MiddleInitial[0],
      lastName: LastName[0],
      email: Email[0],
      phoneNumber: Phone[0],
      sex: Gender[0]?.toLowerCase(),
      dateOfBirth: formatDate(DOB[0]),
      mailingAddress: StreetAddress[0],
      mailingCity: City[0],
      mailingState: State[0],
      mailingZipCode: Zip[0],
      ssn: SSN[0],
      maritalStatus: MaritalStatus[0]?.toLowerCase(),
      employerName: EmployerName[0],
      occupation: Occupation[0],
      netWorth: Networth[0],
      annualIncome: AnnualIncome[0],
      liquidNetWorth: LiquidNetWorth[0],
      federalTaxBracket: TaxRate[0],
      timeHorizon: OverallTimeHorizon[0],
      employmentStatus: EmploymentStatus[0]?.toLowerCase(),
      employerAddress: EmployerStreetAddress[0],
      employerCity: EmployerCity[0],
      employerState: EmployerState[0],
      employerZipCode: EmployerZip[0],
      driversLicenseNumber,
      beneficiaries,
      custom: {
        legal_name: clientName,
        advisor_name: advisorName,
        advisor_gwn_rrn: RRNumber[0],
        phone_home: Phone[0],
        phone_cell: Mobile[0],
        phone_business: BusinessPhone[0],
        id_type: clientIdType,
        id_number: IdNumber[0],
        id_issuer: IdIssuer[0],
        id_date_issue: formatDate(IdDateIssued[0]),
        id_expiration: formatDate(IdDateExpires[0]),
        annual_expenses: AnnualExpenses[0],
        special_expenses: SpecialExpenses[0],
        special_expenses_time_frame: TimeFrameSpecialExpenses[0],
        liquidity_needs: LiquidityNeeds[0],
        decisions_consult: convertToBool(DecConsultAdv[0]),
        decisions_own: convertToBool(DecMyOwn[0]),
        decisions_family_friends: convertToBool(DecInvFriend[0]),
        years_employed: convertToNum(YearsEmployed[0]),
        us_citizen: IsUsCitizen[0],
        investment_experience_mutual_funds_etfs_transactions: MutualAndExchangeFundsYearlyTran[0],
        investment_experience_mutual_funds_etfs_years: MutualAndExchangeFundsExperience[0],
        investment_experience_individual_stocks_transactions: IndividualStocksYearlyTran[0],
        investment_experience_individual_stocks_years: IndividualStocksExperience[0],
        investment_experience_bonds_transactions: BondsYearlyTran[0],
        investment_experience_bonds_years: BondsExperience[0],
        investment_experience_options_transactions: OptionYearlyTran[0],
        investment_experience_options_years: OptionExperience[0],
        investment_experience_securities_futures_transactions: SecuritiesYearlyTran[0],
        investment_experience_securities_futures_years: SecuritiesExperience[0],
        investment_experience_annuities_transactions: AnnuitiesYearlyTran[0],
        investment_experience_annuities_years: AnnuitiesExperience[0],
        investment_experience_alternative_transactions: AlternativeYearlyTran[0],
        investment_experience_alternative_years: AlternativeExperience[0],
        investment_experience_margin_transactions: MarginYearlyTran[0],
        investment_experience_margin_years: MarginExperience[0],
      },
    },
    location: location[0],
  };
};
