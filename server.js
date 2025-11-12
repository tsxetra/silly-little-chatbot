import express from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Middleware
app.use(express.json());
app.use(express.static('public'));

// Helper function to detect if a task needs thinking mode
function isComplexTask(message) {
    const complexKeywords = [
        'essay', 'outline', 'plan', 'strategy', 'analyze', 'compare',
        'explain why', 'solve', 'calculate', 'design', 'create a',
        'write a', 'develop', 'how would', 'what if', 'complex',
        'detailed', 'comprehensive', 'reasoning', 'logic', 'proof'
    ];
    
    const lowerMessage = message.toLowerCase();
    return complexKeywords.some(keyword => lowerMessage.includes(keyword)) || 
           message.length > 100;
}

// Chat endpoint with streaming
app.post('/api/chat', async (req, res) => {
    try {
        const { message, history = [] } = req.body;
        
        if (!message) {
            return res.status(400).json({ error: 'Message is required' });
        }

        // Set up SSE headers
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        // Determine if this is a complex task that needs thinking
        const needsThinking = isComplexTask(message);
        
        // Get the appropriate Gemini model
        const modelName = needsThinking ? 'gemini-2.0-flash-thinking-exp' : 'gemini-2.5-flash';
        
        const model = genAI.getGenerativeModel({ 
            model: modelName,
            systemInstruction: 'You are a friendly and helpful AI assistant. Be warm, conversational, and engaging. Keep responses concise unless the user asks for detailed explanations. Use markdown formatting for better readability. Feel free to express personality while being helpful.'
        });

        // Build conversation history
        const contents = history.map(msg => ({
            role: msg.role,
            parts: [{ text: msg.content }]
        }));
        
        // Add current message
        contents.push({
            role: 'user',
            parts: [{ text: message }]
        });

        // Generate content with streaming
        const result = await model.generateContentStream({ contents });

        // Stream the response
        let thinkingMode = needsThinking;
        let thinkingBuffer = '';
        
        for await (const chunk of result.stream) {
            const chunkText = chunk.text();
            
            if (chunkText) {
                // If using thinking model, try to extract thinking steps
                if (thinkingMode && needsThinking) {
                    // Look for thinking patterns and send them separately
                    const lines = chunkText.split('\n');
                    for (const line of lines) {
                        const trimmed = line.trim();
                        if (trimmed.startsWith('-') || trimmed.startsWith('*') || 
                            trimmed.startsWith('1.') || trimmed.startsWith('2.') ||
                            trimmed.match(/^Step \d+/) || trimmed.match(/^First/) || 
                            trimmed.match(/^Then/) || trimmed.match(/^Next/)) {
                            // This looks like a thinking step
                            const cleanStep = trimmed.replace(/^[-*\d.]+\s*/, '');
                            if (cleanStep.length > 10) {
                                res.write(`data: ${JSON.stringify({ thinking: cleanStep })}\n\n`);
                                await new Promise(resolve => setTimeout(resolve, 100));
                            }
                        }
                    }
                }
                
                // Send the actual text
                res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
            }
        }

        // Send completion signal
        res.write('data: [DONE]\n\n');
        res.end();

    } catch (error) {
        console.error('Error:', error);
        
        if (!res.headersSent) {
            res.status(500).json({ error: 'Failed to generate response' });
        } else {
            res.write(`data: ${JSON.stringify({ error: 'Stream interrupted' })}\n\n`);
            res.end();
        }
    }
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', models: ['gemini-2.5-flash', 'gemini-2.0-flash-thinking-exp'] });
});

app.listen(PORT, () => {
    console.log(`🤖 Minimalist AI Chatbot running on http://localhost:${PORT}`);
    console.log(`📡 Using Gemini 2.5 Flash (with thinking mode for complex tasks)`);
    console.log(`💭 Thinking mode activates for complex requests`);
    
    if (!process.env.GEMINI_API_KEY) {
        console.warn('⚠️  Warning: GEMINI_API_KEY not set in .env file');
    }
});

