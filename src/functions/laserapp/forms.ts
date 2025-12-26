import zlib from 'zlib';
import convert from 'xml-js';
import fetch from 'node-fetch';

type Creds = {
  username: string;
  password: string;
};

const filteredForms = ['Custodial Advantage Short Kit', 'MAP Short Kit'];

export const getForms = async ({ username, password }: Creds) => {
  const res = await fetch('https://www.laserapp.com/cgi-bin/las9/LASXMLGen.cgi/soap/ILASXMLGenerator1', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml;charset=UTF-8',
      SOAPAction: 'urn:LASXMLGeneratorIntf-ILASXMLGenerator#Login',
    },
    body: `
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:LASXMLGeneratorIntf-ILASXMLGenerator">
      <soapenv:Header/>
      <soapenv:Body>
          <urn:Login>
            <Email>${username}</Email>
            <Serial>${password}</Serial>
          </urn:Login>
      </soapenv:Body>
    </soapenv:Envelope>
    `,
  });

  if (!res.ok) {
    throw {
      code: res.status,
      message: 'Unable to get response from Laser App.',
    };
  }

  console.log('Made successful SOAP Call');

  const xmlString = await res.text();
  const jsResponse = convert.xml2js(xmlString);
  const returnString = jsResponse.elements[0].elements[0].elements[0].elements[0].elements[0].text;

  console.log('parsed zgip response');

  if (returnString.includes('Error')) {
    throw {
      code: 400,
      message: returnString,
    };
  }

  const xml = zlib.inflateSync(Buffer.from(returnString, 'base64')).toString();
  const js = convert.xml2js(xml);
  const forms = js.elements[0].elements
    .flatMap((el: any) => el.elements)
    .flatMap((el: any) => el.elements || [])
    .map((el: any) => {
      const { title, filename, majv, formnumber } = el.attributes;
      return { title, filename, majv, formnumber };
    })
    .filter((el: any) => {
      return !filteredForms.includes(el.title);
    });
  console.log('Got the forms from Laser App', forms.length);
  return forms;
};
