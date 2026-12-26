const fs = require('fs');

const filePath = 'C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js';
const fileContent = fs.readFileSync(filePath, 'utf8');

const oldText = `    };
  }
  return {

  return { catch (
    error
  ) {
    closed =
      true;

    opened =
      false;

    try {
      session?.close();
    } catch {}

    console.error(
      "Failed to create Gemini Live session:",
      error,
    );

    throw error;
  }
}`;

const newText = `    };
  } catch (error) {
    closed = true;
    opened = false;
    try {
      session?.close();
    } catch {}
    console.error(
      "Failed to create Gemini Live session:",
      error,
    );
    throw error;
  }`;

const content = fs.readFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js', 'utf8');
const newContent = content.replace(
  '    };\n  }\n  return {\n\n  return { catch (\n    error\n  ) {\n    closed =\n      true;\n\n    opened =\n      false;\n\n    try {\n      session?.close();\n    } catch {}\n\n    console.error(\n      "Failed to create Gemini Live session:",\n      error,\n    );\n\n    throw error;\n  }',
  '    };\n  } catch (error) {\n    closed = true;\n    opened = false;\n    try {\n      session?.close();\n    } catch {}\n    console.error(\n      "Failed to create Gemini Live session:",\n      error,\n    );\n    throw error;\n  }'
);

fs.writeFileSync('C:/Users/prajwal raj/Desktop/ai-voice-platform/backend/services/gemini/geminiLive.js', content, 'utf8');
console.log('Fixed');