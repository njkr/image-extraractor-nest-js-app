import { ChatOpenAI } from '@langchain/openai';
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

enum dataType {
  screenShot = 'screenshot',
  audio = 'audio',
}
type Data = {
  text: string;
  type: dataType;
  id: string;
};

@WebSocketGateway({ cors: true })
export class SocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server: Server;
  private openAi: ChatOpenAI;

  constructor() {
    this.openAi = new ChatOpenAI({
      openAIApiKey: process.env.OPENAI_API_KEY,
      model: 'gpt-5.4-nano',
      temperature: 0,
      modelKwargs: { max_completion_tokens: 512 }, // shorter answers finish sooner
      timeout: 15000, // fail fast instead of hanging
      maxRetries: 1,
    });
  }

  getServer(): Server {
    return this.server;
  }

  afterInit() {
    console.log('socket init');
  }

  handleConnection(client: Socket) {
    console.log('client connected ' + client.id);
  }

  handleDisconnect(client: Socket) {
    console.log('client disconnected ' + client.id);
  }

  @SubscribeMessage('take_screenshot')
  create() {
    this.server.emit('take_screenshot');
  }

  @SubscribeMessage('recording_event')
  async recordingEvent(@MessageBody() isRecording: boolean) {
    this.server.emit('recording_event', isRecording);
  }

  @SubscribeMessage('recording_event_client')
  async recordingEventClient(@MessageBody() isRecording: boolean) {
    this.server.emit('recording_event_client', isRecording);
  }

  @SubscribeMessage('streaming_event')
  async imageData(@MessageBody() data: Data) {
    const { type, id, text } = data;

    const prompt = `
You are a helpful assistant. Answer the question below.

Format your response in markdown. Use explanations, bullet points, lists, code snippets, or other markdown elements as appropriate, and structure the response clearly.

Question: ${text}

Answer in markdown:
`;

    // Tell the client immediately, before the model call starts.
    this.server.emit('stream_response', {
      question: text,
      isError: false,
      type,
      id,
      status: 'start',
      createdAt: new Date().toISOString(),
    });

    try {
      const stream = await this.openAi.stream(prompt);

      for await (const chunk of stream) {
        if (chunk?.content) {
          this.server.emit('stream_response', {
            content: chunk.content,
            isError: false,
            type,
            id,
            status: 'streaming',
            date: new Date().toISOString(),
          });
        }
      }

      this.server.emit('stream_response', {
        isError: false,
        type,
        id,
        status: 'end',
        date: new Date().toISOString(),
      });
    } catch (error) {
      this.server.emit('stream_response', {
        content: error.message,
        isError: true,
        type,
        id,
        status: 'end',
        date: new Date().toISOString(),
      });
      console.error('Error invoking LangChain model:', error);
    }
  }
}
