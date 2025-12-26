import type { APIGatewayEvent, APIGatewayProxyResult } from 'aws-lambda';
import { formatJSONResponse, sendError } from '../../../libs/apiGateway';
import { getUserInfo } from '../../../libs/utils';

export const generateSuggestion = async (event: APIGatewayEvent): Promise<APIGatewayProxyResult> => {
  try {
    const reqUser = await getUserInfo(event);

    const firmId = reqUser['custom:firmId'];
    const userRole = reqUser['custom:role'];
    const sub = reqUser['sub'];

    // Parse request body
    const body = JSON.parse(event.body || '{}');
    const { context, type, prompt } = body;

    if (!context || !type) {
      return sendError(400, { error: 'context and type are required' });
    }

    // Validate user permissions
    if (!['firm-admin', 'advisor'].includes(userRole)) {
      return sendError(403, { error: 'Only firm admins and advisors can use AI suggestions' });
    }

    console.log(`AI suggestion request from user ${sub} in firm ${firmId}`, {
      context,
      type,
      prompt: prompt?.substring(0, 100) + '...', // Log truncated prompt for debugging
    });

    // Mock AI response for now - in real implementation this would call OpenAI/Claude/etc
    const suggestions = generateMockSuggestions(type, context);

    return formatJSONResponse(
      {
        suggestions,
        type,
        context,
        generatedAt: new Date().toISOString(),
        userId: sub,
        firmId,
      },
      event,
    );
  } catch (error) {
    console.error('Error generating AI suggestions:', error);
    return sendError(500, { error: 'Failed to generate AI suggestions' });
  }
};

function generateMockSuggestions(type: string, context: string): string[] {
  const suggestionMap: Record<string, string[]> = {
    'form-field': [
      'Consider adding a field for emergency contact information',
      'Include a section for investment experience level',
      'Add a checkbox for marketing communication preferences',
    ],
    'client-communication': [
      'Schedule a quarterly portfolio review meeting',
      'Send a market update newsletter this month',
      'Follow up on pending document signatures',
    ],
    'document-template': ['Include risk disclosure statements', 'Add clear next steps section', 'Consider adding client signature fields'],
    'workflow-optimization': [
      'Automate client onboarding notifications',
      'Set up reminder for annual account reviews',
      'Create template for common client inquiries',
    ],
  };

  // Use context in the future for more specific suggestions
  const contextBasedSuggestions = suggestionMap[type] || [
    `AI suggestion not available for context: ${context}`,
    'Please try a different suggestion type',
  ];

  return contextBasedSuggestions;
}
